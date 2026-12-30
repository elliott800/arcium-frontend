'use client';

// The Silo panel: three tabs over one catalog.
//   Silo      activate (start its training run, every stack with it) or deactivate it; its time-interval stacks as
//             cards: + adds one, × removes one, which migrates the stack's keepers (out-of-sample Sharpe above 0)
//             into the silo's own catalog and purges the rest (controller/scripts/silo_stack.py)
//   Settings  the silo's settings, Basic (the schema's standard keys) or Advanced (standard and advanced), set on
//             the silo's scope so every stack inherits them (controller/scripts/silo_settings.py)
//   Mixer     the Model tracker beside the models to mix: drag models from the catalog or the tracker into the mix
// The catalog below is the silo's current collection: its own models and its stacks' (a purged stack is gone);
// click a stack card to show only that stack's models. While a training job runs, a strip above the cards shows
// its round, each stack's cycle and stage, and about when the next models land (live_status.progress).
// Changes go to the machine as commands (owner only); the next sync shows them here. The Arcium controller drop-down
// picks the machine (one the account may use) whose silos are listed.
import { useEffect, useMemo, useState } from 'react';
import { Notice, Page, ago, num, sendControl, useJson } from '@/ui/kit';
import type { SiloRegistryRow } from '@/lib/api-types';
import { isStale, useMachines, type JobProgress, type StackProgress } from './machine';
import ControllerPicker, { useController } from './controller-picker';
import ModelFavoritesPanel from '@/legacy/factory/ModelFavoritesPanel';
import '@/legacy/factory/portfolio.css';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- catalog rows carry whatever stat columns the optimizer stored
type Row = Record<string, any>;
type Dict = Record<string, unknown>;
type Kind = 'trader' | 'optimizer';
const RATES = ['M1', 'M2', 'M4', 'M5', 'M10', 'M15', 'M30', 'H1', 'H2', 'H3', 'H4', 'H6', 'H8', 'H12', 'D', 'W'];

// What a silo may override, as the backend's settings schema lists it (core/common/functions/settings_schema.py
// TRADER_OVERRIDES / OPTIMIZER_OVERRIDES): Basic shows the standard keys, Advanced adds the advanced ones. The
// watchlist is set by the engine portfolio, so it is left out here.
const KEYS: Record<Kind, { standard: string[]; advanced: string[] }> = {
  trader: {
    standard: ['mode', 'data_rate', 'sim_balance', 'account_currency', 'broker', 'source',
      'allocation_mode_sim', 'allocation_value_sim', 'allocation_mode_live', 'allocation_value_live'],
    advanced: ['theta', 'hurdle', 'hurdle_switch', 'max_risk', 'timezone', 'cycle_seconds', 'full_snapshots'],
  },
  optimizer: {
    standard: ['alpha_bag.enabled', 'classifier_maker.enabled', 'clf_bag.enabled', 'mixer.enabled', 'mix_ga.enabled',
      'time_mix.enabled', 'migrate_db.enabled', 'time_mix.data_rates', 'time_mix.n_rates', 'optimizer.n_cycles'],
    advanced: ['general.pop_size', 'general.max_generations', 'general.sample_size', 'general.min_sharpe', 'general.holdout_frac',
      'optimizer.run_classifier_every_n_passes', 'optimizer.new_classifiers', 'classifier_maker.n_samples_min',
      'classifier_maker.n_samples_max', 'model_update.sort_by', 'model_update.signal_types'],
  },
};
const CHOICES: Record<string, string[]> = {
  mode: ['simulated', 'live'], data_rate: RATES,
  allocation_mode_sim: ['full', 'percent', 'units'], allocation_mode_live: ['full', 'percent', 'units'],
};
const BOOLS = new Set(['max_risk', 'full_snapshots', 'optimizer.new_classifiers']);
const LISTS = new Set(['time_mix.data_rates', 'model_update.signal_types']);
const OBJECTS = new Set(['model_update.sort_by']);
const TEXTS = new Set(['mode', 'data_rate', 'account_currency', 'broker', 'source', 'timezone', 'allocation_mode_sim', 'allocation_mode_live']);

const parse = <T,>(s: string | null | undefined, fallback: T): T => { try { return s ? JSON.parse(s) as T : fallback; } catch { return fallback; } };
const getDotted = (d: Dict, k: string): unknown => k.split('.').reduce<unknown>((o, p) => (o && typeof o === 'object' ? (o as Dict)[p] : undefined), d);
function setDotted(d: Dict, k: string, v: unknown) {
  const parts = k.split('.');
  let cur = d;
  for (const p of parts.slice(0, -1)) cur = (cur[p] ??= {}) as Dict;
  cur[parts[parts.length - 1]] = v;
}
const norm = (s: string) => s.toLowerCase().replace(/[\s_]+/g, '_');
const label = (k: string) => k.replace(/\./g, ' · ').replace(/_/g, ' ');

async function post<T>(url: string, body: unknown, method = 'POST'): Promise<T> {
  const r = await fetch(url, { method, cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error || `${r.status}`);
  return d as T;
}

/** A catalog row as the engine and the tracker store a model: its hash and name always set. */
function asModel(r: Row): Row {
  return { ...r, model_hash: r.model_hash ?? r.blob_hash ?? r.hash ?? '', signal_name: r.signal_name ?? r.model_name ?? '', model_name: r.model_name ?? r.signal_name ?? '' };
}
const modelId = (r: Row) => [r.model_hash ?? r.blob_hash ?? '', r.catalog_source ?? '', r.signal_name ?? r.model_name ?? '', r.instrument_name ?? '', r.data_rate ?? ''].join('|');
const dragModel = (e: React.DragEvent, r: Row) => {
  const payload = JSON.stringify(asModel(r));
  e.dataTransfer.setData('application/x-arcium-model', payload);
  e.dataTransfer.setData('application/json', payload);
  e.dataTransfer.effectAllowed = 'copy';
};
const readModel = (e: React.DragEvent): Row | null => {
  const raw = e.dataTransfer.getData('application/x-arcium-model') || e.dataTransfer.getData('application/json');
  try { return raw ? asModel(JSON.parse(raw)) : null; } catch { return null; }
};

// ── a training job's progress (the launcher reads its logs every report) ──
/** The clock, ticking every 15 s (Date.now() in render is impure). */
function useNow(ms = 15000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}
const dur = (s: number | null | undefined) => {
  if (s == null || !Number.isFinite(s)) return '—';
  const v = Math.max(0, Math.round(s));
  return v < 90 ? `${v} s` : v < 5400 ? `${Math.round(v / 60)} min` : `${Math.floor(v / 3600)} h ${Math.round((v % 3600) / 60)} min`;
};
// a removed stack's models with an out-of-sample Sharpe at or above this migrate into the silo; the rest are purged
const KEEP_SHARPE = 0.5;
const STAGE: Record<string, string> = { classifier_pipeline: 'training classifiers', clf_bag_pipeline: 'bagging classifiers' };

function JobStrip({ p, age, now }: { p: JobProgress; age: number; now: number }) {
  const left = (t: number | null) => (t == null ? null : (t - now) / 1000);
  return (
    <section className="sp-job" aria-label="Training progress">
      <div className="sp-job-head">
        <span className={`m-badge ${p.running ? (p.stopping ? 'warn' : 'good') : ''}`}>
          {p.running ? (p.stopping ? 'stopping after this round' : 'training') : p.note ?? 'not running'}</span>
        {p.round != null && <b>Round {p.round} of {p.rounds}</b>}
        {p.running && p.round_ends_at != null && <span>round restarts in {dur(left(p.round_ends_at))}</span>}
        {p.ends_at != null && <span className="m-muted">{p.running ? `job ends in ${dur(left(p.ends_at))}` : `ran until ${new Date(p.ends_at).toLocaleString()}`}</span>}
      </div>
      {p.round_started != null && p.round_ends_at != null && p.running && (
        <div className="sp-job-bar" role="progressbar" aria-label="This round" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.round(100 * Math.min(1, Math.max(0, (now - p.round_started) / (p.round_ends_at - p.round_started))))}>
          <i style={{ width: `${100 * Math.min(1, Math.max(0, (now - p.round_started) / (p.round_ends_at - p.round_started)))}%` }} />
        </div>
      )}
      <div className="sp-job-stacks">
        {Object.entries(p.stacks).map(([r, s]) => <StackLine key={r} rate={r} s={s} age={age} />)}
      </div>
    </section>
  );
}

function StackLine({ rate, s, age }: { rate: string; s: StackProgress | null; age: number }) {
  if (!s) return <div className="sp-job-stack"><b>{rate}</b><span className="m-muted">waiting for its first round</span></div>;
  // durations were measured at the report; age (seconds since) moves them on
  const next = s.next_models_s == null ? null : s.next_models_s - age;
  return (
    <div className="sp-job-stack">
      <b>{rate}</b>
      <span>{!s.running ? 'stopped' : s.cycle != null ? `cycle ${s.cycle}${s.stage ? ` · ${STAGE[s.stage] ?? s.stage}` : ''}` : 'starting'}</span>
      <span className="m-muted">{s.cycles_done} done · ~{dur(s.avg_cycle_s)} each</span>
      <span>{s.running && next != null ? (next > 0 ? `next models in ~${dur(next)}` : 'next models any moment') : '—'}</span>
      <span className="m-muted">{s.stored_this_round} stored this round</span>
      {s.log_quiet_s != null && <span className="m-badge warn" title="Its log has not moved in a while: a long stage, or stuck">quiet {dur(s.log_quiet_s)}</span>}
    </div>
  );
}

// ── the catalog: this silo's current collection ──
function Catalog({ rows: all, stackOf, loading, only, showAll }: {
  rows: Row[]; stackOf: (src: string) => string; loading: boolean; only: string | null; showAll: () => void;
}) {
  const rows = only ? all.filter(r => stackOf(r.catalog_source) === only) : all;
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ k: string; desc: boolean }>({ k: 'oos_sr', desc: true });
  const cols: { k: string; label: string; num?: boolean; v: (r: Row) => string | number | null }[] = [
    { k: 'name', label: 'Model', v: r => r.model_name ?? r.signal_name ?? '' },
    { k: 'stack', label: 'Stack', v: r => stackOf(r.catalog_source) },
    { k: 'model_type', label: 'Type', v: r => r.model_type ?? r.type ?? '' },
    { k: 'data_rate', label: 'Rate', v: r => r.data_rate ?? '' },
    { k: 'instrument_name', label: 'Instrument', v: r => r.instrument_name || 'all' },
    { k: 'ins_sr', label: 'IS Sharpe', num: true, v: r => r.ins_sr ?? null },
    { k: 'oos_sr', label: 'OOS Sharpe', num: true, v: r => r.oos_sr ?? null },
    { k: 'oos_accuracy', label: 'OOS acc.', num: true, v: r => r.oos_accuracy ?? null },
  ];
  const term = q.trim().toLowerCase();
  const c = cols.find(x => x.k === sort.k) ?? cols[0];
  const shown = rows.filter(r => !term || cols.some(x => String(x.v(r) ?? '').toLowerCase().includes(term)))
    .sort((a, b) => {
      const x = c.v(a), y = c.v(b);
      const d = c.num ? (Number(x ?? -Infinity) - Number(y ?? -Infinity)) : String(x).localeCompare(String(y));
      return sort.desc ? -d : d;
    }).slice(0, 500);
  return (
    <section className="eh-box">
      <div className="eh-bar" style={{ marginBottom: 6 }}>
        <h2 className="eh-title" style={{ margin: 0 }}>Catalog</h2>
        {only && <span className="m-badge">{only === 'silo' ? "the silo's own" : `${only} stack`} only <button type="button" className="fx-x" aria-label="Show every stack" onClick={showAll}>×</button></span>}
        <span className="m-muted" style={{ fontSize: 12.5 }}>{loading ? 'Loading…' : `${shown.length} of ${rows.length} models · drag a row into the Mixer or the Model tracker`}</span>
        <input className="m-input" style={{ marginLeft: 'auto', width: 200 }} placeholder="Find" aria-label="Find a model" value={q} onChange={e => setQ(e.target.value)} />
      </div>
      <div className="m-table-wrap" style={{ maxHeight: 420 }}>
        <table className="m-table">
          <thead><tr>{cols.map(x => (
            <th key={x.k} className={x.num ? 'm-num' : ''} aria-sort={sort.k === x.k ? (sort.desc ? 'descending' : 'ascending') : 'none'}
              onClick={() => setSort(s => ({ k: x.k, desc: s.k === x.k ? !s.desc : !!x.num }))}>{x.label}{sort.k === x.k ? (sort.desc ? ' ▾' : ' ▴') : ''}</th>
          ))}</tr></thead>
          <tbody>{shown.map((r, i) => (
            <tr key={`${modelId(r)}-${i}`} draggable onDragStart={e => dragModel(e, r)} style={{ cursor: 'grab' }}>
              {cols.map(x => <td key={x.k} className={x.num ? 'm-num' : ''}>{x.num ? num(x.v(r), x.k === 'oos_accuracy' ? 3 : 2) : String(x.v(r) || '–')}</td>)}
            </tr>
          ))}</tbody>
        </table>
        {!loading && !rows.length && <p className="m-empty">{only ? 'No models from this stack yet.' : 'No models in this silo\u2019s collection yet.'}</p>}
      </div>
    </section>
  );
}

// ── Settings: Basic or Advanced, for the silo and every stack ──
const showValue = (v: unknown) => (v === null || v === undefined ? '' : Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v));
function typedValue(k: string, text: string): unknown {
  if (k.endsWith('.enabled') || BOOLS.has(k)) return text === 'true';
  if (LISTS.has(k)) return text.split(/[\s,]+/).map(s => s.trim()).filter(Boolean);
  if (OBJECTS.has(k)) {
    try { return JSON.parse(text); } catch { throw new Error(`${label(k)} is a JSON dictionary, e.g. {"oos_sr": 1}`); }
  }
  if (TEXTS.has(k)) return text;
  if (text.trim() === '') return null;
  const n = Number(text);
  if (!Number.isFinite(n)) throw new Error(`${label(k)} is a number`);
  return n;
}

function SettingsTab({ trader, optimizer, canEdit, send }: {
  trader: Dict; optimizer: Dict; canEdit: boolean; send: (settings: Partial<Record<Kind, Dict>>) => Promise<boolean>;
}) {
  const [level, setLevel] = useState<'basic' | 'advanced'>('basic');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const current: Record<Kind, Dict> = { trader, optimizer };
  async function save() {
    const out: Partial<Record<Kind, Dict>> = {};
    try {
      for (const [id, text] of Object.entries(edits)) {
        const [kind, k] = id.split(':') as [Kind, string];
        setDotted((out[kind] ??= {}), k, typedValue(k, text));
      }
    } catch (e) { window.alert((e as Error).message); return; }
    setBusy(true);
    try { if (await send(out)) setEdits({}); } finally { setBusy(false); }
  }
  const field = (kind: Kind, k: string) => {
    const id = `${kind}:${k}`;
    const was = showValue(getDotted(current[kind], k));
    const text = edits[id] ?? was;
    const set = (t: string) => setEdits(e => {
      const n = { ...e };
      if (t === was) delete n[id]; else n[id] = t;
      return n;
    });
    const bool = k.endsWith('.enabled') || BOOLS.has(k);
    return (
      <label key={id} className="sp-field">
        <span>{label(k)}{id in edits && <b className="sp-changed"> · changed</b>}</span>
        {bool ? (
          <select className="m-input" disabled={!canEdit} value={text === 'true' || text === 'false' ? text : ''} onChange={e => set(e.target.value)}>
            {text !== 'true' && text !== 'false' && <option value="">default</option>}
            <option value="true">on</option><option value="false">off</option>
          </select>
        ) : CHOICES[k] ? (
          <select className="m-input" disabled={!canEdit} value={text} onChange={e => set(e.target.value)}>
            {!CHOICES[k].includes(text) && <option value={text}>{text || '—'}</option>}
            {CHOICES[k].map(o => <option key={o} value={o}>{o}</option>)}
          </select>
        ) : (
          <input className="m-input" disabled={!canEdit} value={text} onChange={e => set(e.target.value)} placeholder="default" />
        )}
      </label>
    );
  };
  const n = Object.keys(edits).length;
  const group = (kind: Kind, title: string) => (
    <section className="eh-box">
      <h2 className="eh-title">{title}</h2>
      <div className="sp-grid">
        {KEYS[kind].standard.map(k => field(kind, k))}
        {level === 'advanced' && KEYS[kind].advanced.map(k => field(kind, k))}
      </div>
    </section>
  );
  return (
    <div className="eh">
      <div className="eh-bar">
        <div className="eh-mode" role="group" aria-label="Settings level">
          {(['basic', 'advanced'] as const).map(l => (
            <button key={l} type="button" aria-pressed={level === l} className={level === l ? 'on' : ''} onClick={() => setLevel(l)}>{l === 'basic' ? 'Basic' : 'Advanced'}</button>
          ))}
        </div>
        <span className="m-muted" style={{ fontSize: 12.5 }}>For the silo and all its stacks (each stack keeps its own data rate).</span>
        {canEdit && <>
          <button className="m-btn" style={{ marginLeft: 'auto' }} disabled={!n || busy} onClick={() => setEdits({})}>Discard</button>
          <button className="m-btn primary" disabled={!n || busy} onClick={save}>{busy ? 'Sending…' : `Save${n ? ` ${n}` : ''}`}</button>
        </>}
      </div>
      {!canEdit && <p className="m-muted" style={{ margin: 0 }}>Only the owner changes settings; these are read-only.</p>}
      {group('trader', 'Trader')}
      {group('optimizer', 'Optimizer')}
    </div>
  );
}

// ── Mixer: the model tracker beside the models to mix ──
function MixerTab({ silo, storeKey }: { silo: string; storeKey: string }) {
  const [mix, setMix] = useState<Row[]>(() => {
    if (typeof window === 'undefined') return [];
    try { return JSON.parse(window.localStorage.getItem(storeKey) ?? '[]') as Row[]; } catch { return []; }
  });
  useEffect(() => { window.localStorage.setItem(storeKey, JSON.stringify(mix)); }, [mix, storeKey]);
  const [over, setOver] = useState(false);
  const [favorites, setFavorites] = useState<Record<string, Row[]>>({});
  const [favList, setFavList] = useState('favorites');
  useEffect(() => { fetch('/api/models/favorites', { cache: 'no-store' }).then(r => r.json()).then(d => setFavorites(d.favorites ?? {})).catch(() => {}); }, []);
  const favPost = async (row: Row, list: string, action: 'add' | 'remove') => {
    const d = await post<{ favorites: Record<string, Row[]> }>('/api/models/favorites', { list, row: asModel(row), action }).catch(() => null);
    if (d) setFavorites(d.favorites ?? {});
  };
  const favPut = async (next: Record<string, Row[]>) => {
    const d = await post<{ favorites: Record<string, Row[]> }>('/api/models/favorites', { favorites: next }, 'PUT').catch(() => null);
    if (d) setFavorites(d.favorites ?? {});
  };
  const add = (r: Row | null) => { if (r && !mix.some(m => modelId(m) === modelId(r))) setMix(m => [...m, r]); };
  const rates = [...new Set(mix.map(m => m.data_rate).filter(Boolean))];
  return (
    <div className="sp-mixer">
      <div className="eh-managers"><ModelFavoritesPanel siloName={silo} siloKey={silo} favorites={favorites} activeList={favList} setActiveList={setFavList}
        onToggle={(row, list, a) => favPost(row, list, a ? 'add' : 'remove')} onCreate={name => favPut({ ...favorites, [name]: favorites[name] ?? [] })}
        onRemove={(row, list) => favPost(row, list, 'remove')} onDropRow={(row, list) => favPost(row, list, 'add')} onReplaceAll={favPut}
        beginDrag={dragModel} parseDrop={readModel} /></div>
      <section className={`eh-box sp-mix${over ? ' over' : ''}`} aria-label="Models to mix"
        onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); add(readModel(e)); }}>
        <div className="eh-bar" style={{ marginBottom: 6 }}>
          <h2 className="eh-title" style={{ margin: 0 }}>Models to mix</h2>
          <span className="m-muted" style={{ fontSize: 12.5 }}>{mix.length} model{mix.length === 1 ? '' : 's'}
            {mix.length > 1 ? ` · ${rates.length > 1 ? `time mix across ${rates.join(', ')}` : `mix at ${rates[0] ?? '?'}`}` : ''}</span>
          <button className="m-btn" style={{ marginLeft: 'auto' }} disabled={!mix.length} onClick={() => setMix([])}>Clear</button>
          <button className="m-btn primary" disabled title="The machine's mix runner for picked models is not built yet">Mix</button>
        </div>
        {mix.length ? (
          <table className="m-table"><tbody>{mix.map(m => (
            <tr key={modelId(m)} draggable onDragStart={e => dragModel(e, m)}>
              <td>{m.model_name || m.signal_name || '–'}</td><td>{m.data_rate || '–'}</td><td>{m.instrument_name || 'all'}</td>
              <td className="m-num">{num(m.oos_sr)}</td>
              <td><button className="fx-x" aria-label={`Remove ${m.model_name || m.signal_name} from the mix`} onClick={() => setMix(x => x.filter(y => modelId(y) !== modelId(m)))}>×</button></td>
            </tr>
          ))}</tbody></table>
        ) : <p className="m-empty">Drag models here from the Model tracker or the catalog below.</p>}
        <p className="m-muted" style={{ fontSize: 12, margin: '6px 0 0' }}>Models at one data rate are mixed; across rates, time mixed. The list is kept in this browser.</p>
      </section>
    </div>
  );
}

export default function SiloPanel() {
  const { data: silosRaw, error } = useJson<SiloRegistryRow[]>('/api/silos', 30000);
  const { data: me } = useJson<{ role?: string; username?: string }>('/api/me');
  const { data: machines, control, reload } = useMachines();
  const owner = me?.role === 'admin' && control;
  const silos = useMemo(() => {
    // one row per silo and machine (the registry can repeat a silo)
    const seen = new Set<string>();
    return (silosRaw ?? []).filter(s => { const k = `${s.machine_name}/${s.silo_name}`; if (seen.has(k)) return false; seen.add(k); return true; });
  }, [silosRaw]);
  // the Arcium controllers the account may use (/api/machines/status lists only those), and the picked one's silos
  const controllers = useMemo(() => (machines ?? []).map(x => x.machine_name), [machines]);
  const [controller, setController] = useController(controllers);
  const here = useMemo(() => silos.filter(s => s.machine_name === controller), [silos, controller]);
  const [pick, setPick] = useState('');
  const silo = here.find(s => `${s.machine_name}/${s.silo_name}` === pick) ?? here[0] ?? null;
  const [tab, setTab] = useState<'silo' | 'settings' | 'mixer'>('silo');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [newRate, setNewRate] = useState('');
  const [filter, setFilter] = useState<{ silo: string; stack: string } | null>(null);   // a clicked stack card
  const now = useNow();

  const name = silo?.silo_name ?? '';
  const person = silo?.person_name || me?.username || '';
  const trader = useMemo(() => parse<Dict>(silo?.trader_settings, {}), [silo?.trader_settings]);
  const optimizer = useMemo(() => parse<Dict>(silo?.optimizer_settings, {}), [silo?.optimizer_settings]);
  const stacks = useMemo(() => parse<string[]>(silo?.stack_rates, []), [silo?.stack_rates]);
  const built = parse<string[]>(silo?.built_rates, []);
  // stacks removed before purging existed still have catalog rows (a source with no stack folder): shown as cards to purge
  const { data: allSources } = useJson<string[]>('/api/catalogs');
  const prefix = `stack/${person}/${name}/`;
  const leftovers = useMemo(() => (allSources ?? []).filter(x => x.startsWith(prefix)).map(x => x.slice(prefix.length))
    .filter(r => RATES.includes(r) && !stacks.includes(r)).sort((a, b) => RATES.indexOf(a) - RATES.indexOf(b)), [allSources, prefix, stacks]);
  const sources = useMemo(() => (name ? [name, ...[...stacks, ...leftovers].map(r => `${prefix}${r}`)] : []), [name, prefix, stacks, leftovers]);
  const stackOf = (src: string) => (src === name ? 'silo' : String(src ?? '').split('/').pop() ?? '');

  // the catalog: the silo's own models and each current stack's (a purged stack's source is not asked for)
  const catKey = sources.join('|');
  const [catalog, setCatalog] = useState<{ key: string; rows: Row[] } | null>(null);
  useEffect(() => {
    if (!sources.length) return;
    let live = true;
    Promise.all(sources.map(s => fetch(`/api/catalogs?table=stats&source=${encodeURIComponent(s)}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : [])).then(d => (Array.isArray(d) ? d as Row[] : []).map(x => ({ ...x, catalog_source: x.catalog_source ?? s }))).catch(() => [] as Row[])))
      .then(parts => { if (live) setCatalog({ key: sources.join('|'), rows: parts.flat() }); });
    return () => { live = false; };
  }, [sources]);
  const fetched = useMemo(() => (catalog?.key === catKey ? catalog.rows : []), [catalog, catKey]);
  // the current collection: the silo's own and its stacks' (a leftover stack's rows only count toward its card)
  const rows = useMemo(() => fetched.filter(r => !leftovers.includes(stackOf(r.catalog_source))), [fetched, leftovers]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of fetched) { const k = r.catalog_source === name ? 'silo' : String(r.catalog_source ?? '').split('/').pop() ?? ''; c[k] = (c[k] ?? 0) + 1; }
    return c;
  }, [fetched, name]);

  const m = (machines ?? []).find(x => x.machine_name === silo?.machine_name);
  const training = Object.entries(m?.live_status?.training ?? {}).some(([k, v]) => norm(k) === norm(name) && !!v);
  const job = Object.entries(m?.live_status?.progress ?? {}).find(([k]) => norm(k) === norm(name))?.[1] ?? null;
  const reportAge = m?.live_status_at ? Math.max(0, (now - new Date(m.live_status_at).getTime()) / 1000) : 0;
  const only = filter && filter.silo === `${silo?.machine_name}/${name}` ? filter.stack : null;
  const pickStack = (k: string) => setFilter(only === k ? null : { silo: `${silo?.machine_name}/${name}`, stack: k });
  const card = (k: string) => ({
    role: 'button', tabIndex: 0, 'aria-pressed': only === k, title: only === k ? 'Show every stack' : 'Show only this stack\u2019s models',
    onClick: () => pickStack(k), onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickStack(k); } },
  });
  const stale = !m || isStale(m);

  async function command(cmd: string, flags: Dict, done: string): Promise<boolean> {
    if (!silo?.machine_name) return false;
    try {
      await post('/api/scripts/dispatch', { machine_name: silo.machine_name, command: cmd, flags });
      setMsg({ ok: true, text: `${done} The machine runs it within a minute; the next sync shows it here.` });
      return true;
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); return false; }
  }
  async function activate(on: boolean) {
    if (!silo?.machine_name) return;
    if (!on && !window.confirm(`Deactivate ${name}? Its training run (every stack) stops.`)) return;
    const { ok, data } = await sendControl(silo.machine_name, on ? 'train' : 'untrain', { silo: name });
    setMsg(ok ? { ok: true, text: `${on ? 'Activating' : 'Deactivating'} ${name}.` } : { ok: false, text: data.error || 'Could not send the command.' });
    for (let i = 1; i <= 8; i++) setTimeout(reload, i * 1500);
  }
  function removeStack(rate: string) {
    const n = counts[rate] ?? 0;
    if (!window.confirm(`${leftovers.includes(rate) ? 'Purge what is left of' : 'Remove'} the ${rate} stack of ${name}?\n\nIts run is stopped. Of its ${n} model${n === 1 ? '' : 's'}, those with an out-of-sample Sharpe of ${KEEP_SHARPE} or more migrate into ${name}'s own catalog; the rest are purged, with any engine assignments to them. A backup is kept on the machine.`)) return;
    void command('silo_stack', { action: leftovers.includes(rate) ? 'purge' : 'remove', silo: name, rate, min_sharpe: KEEP_SHARPE },
      `${leftovers.includes(rate) ? 'Purging' : 'Removing'} the ${rate} stack: stopping its run, migrating models with OOS Sharpe ≥ ${KEEP_SHARPE} and purging the rest.`);
  }
  function addStack() {
    if (!newRate) return;
    void command('silo_stack', { action: 'add', silo: name, rate: newRate }, `Adding a ${newRate} stack to ${name}.`);
    setNewRate('');
  }
  const ownRate = String(trader.data_rate ?? (optimizer.general as Dict | undefined)?.data_rate ?? '—');

  return (
    <Page title="Silo" intro="A silo's stacks, settings and mixer, over its catalog.">
      <Notice msg={msg} />
      {error && <p className="m-error">{error}</p>}
      {machines && !controllers.length && <div className="m-card m-empty">No Arcium controller has been shared with this account yet.</div>}
      {controllers.length > 0 && !silo && (
        <div className="eh-bar">
          <ControllerPicker names={controllers} value={controller} onChange={setController} />
          {silosRaw && <span className="m-muted">No silos reported on {controller} yet.</span>}
        </div>
      )}
      {silo && (
        <div className="eh">
          <div className="eh-bar">
            <div className="eh-tabs" role="tablist" aria-label="Silo, settings and mixer" style={{ margin: 0 }}>
              {([['silo', 'Silo'], ['settings', 'Settings'], ['mixer', 'Mixer']] as const).map(([id, t]) => (
                <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{t}</button>
              ))}
            </div>
            <ControllerPicker names={controllers} value={controller} onChange={setController} />
            {here.length > 1 ? (
              <select className="m-input" aria-label="Silo" value={`${silo.machine_name}/${silo.silo_name}`} onChange={e => setPick(e.target.value)}>
                {here.map(s => <option key={`${s.machine_name}/${s.silo_name}`} value={`${s.machine_name}/${s.silo_name}`}>{s.silo_name}</option>)}
              </select>
            ) : <b>{name}</b>}
            <span className={`m-badge ${training ? 'good' : ''}`}>{training ? 'active · training' : 'inactive'}</span>
            <span className="m-muted" style={{ fontSize: 12.5 }}>synced {ago(silo.last_synced)}</span>
          </div>

          {tab === 'silo' && (
            <>
              <div className="eh-bar">
                {owner ? (training
                  ? <button className="m-btn danger" onClick={() => activate(false)}>Deactivate</button>
                  : <button className="m-btn primary" disabled={stale} onClick={() => activate(true)}>Activate</button>)
                  : <span className="m-muted" style={{ fontSize: 12.5 }}>Only the owner activates silos and changes stacks.</span>}
                <span className="m-muted" style={{ fontSize: 12.5 }}>Activate trains the silo and all its stacks; deactivate stops them.</span>
              </div>
              {job && <JobStrip p={job} age={reportAge} now={now} />}
              <div className="sp-stacks" aria-label="Time-interval stacks: click one to show only its models">
                <div className={`sp-stack sp-primary sp-pick${only === 'silo' ? ' on' : ''}`} {...card('silo')}>
                  <b>{ownRate}</b><span>the silo&apos;s own</span><small>{counts.silo ?? 0} models</small></div>
                {stacks.map(r => (
                  <div key={r} className={`sp-stack sp-pick${only === r ? ' on' : ''}`} {...card(r)}>
                    {owner && <button className="fx-x sp-remove" aria-label={`Remove the ${r} stack`} title="Remove: migrate its keepers, purge the rest"
                      onClick={e => { e.stopPropagation(); removeStack(r); }} onKeyDown={e => e.stopPropagation()}>×</button>}
                    <b>{r}</b><span>time interval stack</span>
                    <small>{counts[r] ?? 0} models{built.includes(r) ? '' : ' · not built'}</small>
                    {job?.stacks[r]?.running && <small className="sp-live">{job.stacks[r]!.cycle != null ? `cycle ${job.stacks[r]!.cycle}` : 'starting'}</small>}
                  </div>
                ))}
                {leftovers.map(r => (
                  <div key={r} className={`sp-stack sp-leftover sp-pick${only === r ? ' on' : ''}`} {...card(r)}>
                    <b>{r}</b><span>removed, not purged</span><small>{counts[r] ?? 0} models in the catalog</small>
                    {owner && <button className="m-btn" style={{ marginTop: 4 }} onClick={e => { e.stopPropagation(); removeStack(r); }} onKeyDown={e => e.stopPropagation()}>Purge</button>}
                  </div>
                ))}
                {owner && (
                  <div className="sp-stack sp-add">
                    <select className="m-input" aria-label="Data rate for a new stack" value={newRate} onChange={e => setNewRate(e.target.value)}>
                      <option value="">+ stack</option>
                      {RATES.filter(r => !stacks.includes(r)).map(r => <option key={r} value={r}>{r}</option>)}
                    </select>
                    <button className="m-btn" disabled={!newRate} onClick={addStack}>Add</button>
                  </div>
                )}
              </div>
            </>
          )}
          {tab === 'settings' && (
            <SettingsTab key={name} trader={trader} optimizer={optimizer} canEdit={owner}
              send={s => command('silo_settings', { silo: name, settings: JSON.stringify(s) }, `Settings sent for ${name} and its stacks.`)} />
          )}
          {tab === 'mixer' && <MixerTab key={name} silo={name} storeKey={`arcium.mix.${silo.machine_name}/${name}`} />}

          <Catalog rows={only && leftovers.includes(only) ? fetched : rows} stackOf={stackOf} loading={!catalog || catalog.key !== catKey}
            only={only} showAll={() => setFilter(null)} />
        </div>
      )}
    </Page>
  );
}
