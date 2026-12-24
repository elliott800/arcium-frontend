'use client';

// The Engine Hangar, top to bottom: Live or Simulated (and the silo, with the run controls); Save and Load a named
// engine setup; the engine's NAV and cash balance curves; the engine portfolio, its instruments and the model each
// trades (or one model for the whole portfolio), built by drag and drop; and below, the Portfolio watchlist and the
// Model tracker to drag from. A setup saves on the site at once (/api/engines/config) and, on the owner's live site,
// is sent to the controller machine in the background (apply_watchlist, add_model_to_silo, remove_model_from_silo).
// Live runs only on the OANDA practice account: the backend refuses anything else.
// The Arcium controller drop-down picks the machine (one the account may use) whose engines are listed. New engine
// (the owner) creates one for a silo on that machine: the hangar_create command (controller/scripts/hangar_create.py)
// deploys a backend v2 engine from the frozen engine, or adds a v1 silo's engines to the launcher's list.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Notice, Page, ago, num, useJson } from '@/ui/kit';
import { isStale, useControl, useMachines, type EngineState, type HangarEngine } from './machine';
import type { SiloRegistryRow } from '@/lib/api-types';
import ControllerPicker, { useController } from './controller-picker';
import EnginePortfolio, { type EngineConfig, type EngineModel } from '@/legacy/factory/EnginePortfolio';
import ModelFavoritesPanel from '@/legacy/factory/ModelFavoritesPanel';
import WatchlistPanel from '@/legacy/factory/WatchlistPanel';
import '@/legacy/factory/portfolio.css';

type Kind = 'sim' | 'live';
interface Point { cycle_time: string; equity: number | null; balance: number | null }
interface Saved { name: string; silo_key: string; engine_kind: string; config: EngineConfig; updated_at?: string }
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- catalog rows carry whatever stat columns the optimizer stored
type Row = Record<string, any>;

const NAV_C = '#2563eb', CASH_C = '#d97706';
const EMPTY_SEED = { name: null, instruments: [] as string[], models: {} as Record<string, EngineModel> };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error || `${r.status}`);
  return d as T;
}

/** A catalog or favourites row as the engine stores a model: its hash and name always set. */
function normalizeModel(row: Row): Row {
  let nested: Row = {};
  if (typeof row?.row_json === 'string') { try { nested = JSON.parse(row.row_json); } catch { /* plain row */ } }
  const m = { ...nested, ...(row ?? {}) };
  const hash = m.model_hash ?? m.blob_hash ?? m.hash ?? m.constructor_ref ?? m.hash_reference ?? m.signal_hash ?? '';
  return { ...m, model_hash: hash, signal_name: m.signal_name ?? m.model_name ?? m.name ?? '', model_name: m.model_name ?? m.signal_name ?? m.name ?? '' };
}

// ── the NAV and cash balance curves: one value axis (both in the account's currency), hover for the numbers ──
function NavChart({ points }: { points: Point[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const pts = points.map(p => ({ t: new Date(p.cycle_time).getTime(), nav: p.equity ?? p.balance, cash: p.balance }))
    .filter(p => Number.isFinite(p.t) && (p.nav != null || p.cash != null));
  if (pts.length < 2) return <p className="m-muted" style={{ margin: '24px 0' }}>No NAV synced for this engine yet: it fills in once the engine runs.</p>;
  const W = 760, H = 240, L = 64, R = 12, T = 10, B = 24;
  const vals = pts.flatMap(p => [p.nav, p.cash]).filter((v): v is number => v != null && Number.isFinite(v));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi === lo) { hi += 1; lo -= 1; }
  const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t === t0 ? t0 + 1 : pts[pts.length - 1].t;
  const x = (t: number) => L + ((t - t0) / (t1 - t0)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const line = (k: 'nav' | 'cash') => pts.filter(p => p[k] != null).map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p[k]!).toFixed(1)}`).join(' ');
  const ticks = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4);
  const days = (t1 - t0) / 86_400_000;
  const tlabel = (t: number) => new Date(t).toLocaleDateString(undefined, days > 300 ? { month: 'short', year: '2-digit' } : { month: 'short', day: 'numeric' });
  const h = hover !== null ? pts[hover] : null;
  const move = (e: React.PointerEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const t = t0 + Math.min(1, Math.max(0, (((e.clientX - r.left) / r.width) * W - L) / (W - L - R))) * (t1 - t0);
    let best = 0;
    for (let i = 1; i < pts.length; i++) if (Math.abs(pts[i].t - t) < Math.abs(pts[best].t - t)) best = i;
    setHover(best);
  };
  return (
    <div className="eh-chart">
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} onPointerMove={move} onPointerLeave={() => setHover(null)} role="img"
        aria-label={`NAV from ${num(pts[0].nav)} to ${num(pts[pts.length - 1].nav)}; cash balance ${num(pts[pts.length - 1].cash)}`}>
        {ticks.map(v => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="grid" />
            <text x={L - 8} y={y(v) + 4} textAnchor="end" className="axis">{num(v, hi - lo > 50 ? 0 : 2)}</text>
          </g>
        ))}
        {[0, 0.25, 0.5, 0.75, 1].map(f => { const t = t0 + f * (t1 - t0); return (
          <text key={f} x={x(t)} y={H - 6} textAnchor={f === 0 ? 'start' : f === 1 ? 'end' : 'middle'} className="axis">{tlabel(t)}</text>
        ); })}
        <path d={line('cash')} fill="none" stroke={CASH_C} strokeWidth={2} strokeLinejoin="round" />
        <path d={line('nav')} fill="none" stroke={NAV_C} strokeWidth={2} strokeLinejoin="round" />
        {h && <>
          <line x1={x(h.t)} x2={x(h.t)} y1={T} y2={H - B} stroke="var(--muted)" strokeDasharray="3 3" />
          {h.nav != null && <circle cx={x(h.t)} cy={y(h.nav)} r={4} fill={NAV_C} stroke="#fff" strokeWidth={2} />}
          {h.cash != null && <circle cx={x(h.t)} cy={y(h.cash)} r={4} fill={CASH_C} stroke="#fff" strokeWidth={2} />}
        </>}
      </svg>
      {h && hover !== null && (
        <div className="eh-tip" style={{ left: `${Math.min(72, (x(h.t) / W) * 100)}%` }}>
          <div className="m-muted">{new Date(h.t).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
          <div><i style={{ display: 'inline-block', width: 10, height: 3, background: NAV_C, marginRight: 6, verticalAlign: 'middle' }} />NAV <b>{num(h.nav)}</b></div>
          <div><i style={{ display: 'inline-block', width: 10, height: 3, background: CASH_C, marginRight: 6, verticalAlign: 'middle' }} />Cash <b>{num(h.cash)}</b></div>
        </div>
      )}
      <div className="eh-legend">
        <span><i style={{ background: NAV_C }} />NAV value <b className="m-num">{num(pts[pts.length - 1].nav)}</b></span>
        <span><i style={{ background: CASH_C }} />Cash balance <b className="m-num">{num(pts[pts.length - 1].cash)}</b></span>
      </div>
    </div>
  );
}

// ── New engine: one for a silo on the picked controller (the owner; the machine runs hangar_create) ──
const ENGINE_NAME = /^[a-z][a-z0-9_]{1,40}$/;
function NewEngine({ machine, silos, taken, onDone, onError }: {
  machine: string; silos: string[]; taken: string[]; onDone: (text: string) => void; onError: (text: string) => void;
}) {
  const [name, setName] = useState('');
  const [silo, setSilo] = useState('');
  const [run, setRun] = useState<'off' | 'simulated'>('off');
  const [busy, setBusy] = useState(false);
  const bad = name && !ENGINE_NAME.test(name) ? 'Lowercase letters, digits and _, starting with a letter (2 to 41 characters).'
    : taken.includes(name) ? `${machine} already has an engine ${name}.` : '';
  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!name || !silo || bad) return;
    setBusy(true);
    try {
      await api('/api/scripts/dispatch', { method: 'POST', body: JSON.stringify({ machine_name: machine, command: 'hangar_create', flags: { engine: name, silo, run } }) });
      onDone(`Creating ${name} for ${silo} on ${machine}${run === 'simulated' ? ', then running it simulated' : ''}. The machine runs it within a minute; it shows here at the next report.`);
    } catch (err) { onError((err as Error).message); } finally { setBusy(false); }
  }
  return (
    <form className="eh-box eh-new" onSubmit={create} aria-label="New engine">
      <h2 className="eh-title">New engine on {machine}</h2>
      <div className="eh-bar">
        <label className="sp-field">Name
          <input className="m-input" value={name} onChange={e => setName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'))}
            placeholder="e.g. clf_daily_sim" aria-invalid={!!bad} autoFocus /></label>
        <label className="sp-field">Silo
          <select className="m-input" value={silo} onChange={e => setSilo(e.target.value)}>
            <option value="">{silos.length ? 'Choose a silo' : 'No silos reported'}</option>
            {silos.map(s => <option key={s} value={s}>{s}</option>)}
          </select></label>
        <label className="sp-field">Start as
          <select className="m-input" value={run} onChange={e => setRun(e.target.value as 'off' | 'simulated')}>
            <option value="off">Off (start it later)</option>
            <option value="simulated">Simulated</option>
          </select></label>
        <button className="m-btn primary" type="submit" disabled={busy || !name || !silo || !!bad} style={{ alignSelf: 'end' }}>{busy ? 'Sending…' : 'Create'}</button>
      </div>
      {bad ? <p className="m-error" style={{ fontSize: 12.5, margin: 0 }}>{bad}</p>
        : <p className="m-muted" style={{ fontSize: 12.5, margin: 0 }}>Backend v2 silos get a new engine from the frozen engine; a v1 silo&apos;s simulated and live engines are added to this list. Live is never started from here.</p>}
    </form>
  );
}

// ── the run controls for the open engine ──
function RunControls({ machine, silo, kind, state, stale, control, send, extra }: {
  machine: string; silo: string; kind: Kind; state?: EngineState; stale: boolean; control: boolean; extra?: ReactNode;
  send: (m: string, a: string, x?: Record<string, unknown>) => void;
}) {
  const [cycles, setCycles] = useState('');
  const [balance, setBalance] = useState('10000');
  const running = !!state?.pid;
  const label = kind === 'live' ? 'live' : 'simulated';
  const start = () => {
    if (kind === 'live' && !window.confirm(`Start ${silo} live on the OANDA practice account?`)) return;
    send(machine, 'engine_start', { silo, kind, ...(cycles ? { max_cycles: Number(cycles) } : {}), ...(kind === 'sim' ? { sim_balance: Number(balance) } : {}) });
  };
  return (
    <>
      <span className={`m-badge ${running ? 'good' : state?.state === 'failed' ? 'bad' : ''}`}>{state?.state ?? 'not run'}</span>
      {state && <span className="m-muted m-num">cycle {state.cycle}{state.max_cycles ? ` / ${state.max_cycles}` : ''} · {ago(state.updated)}</span>}
      {control && (running ? (
        <>
          <button className="m-btn" onClick={() => send(machine, 'engine_stop', { silo, kind })}>Stop</button>
          <button className="m-btn danger" onClick={() => window.confirm(`Kill ${silo} (${label}) now?`) && send(machine, 'engine_stop', { silo, kind, force: true })}>Kill</button>
        </>
      ) : (
        <>
          <input className="m-input" style={{ width: 80 }} inputMode="numeric" placeholder="cycles" aria-label="Cycles (empty: run until stopped)"
            value={cycles} onChange={e => setCycles(e.target.value.replace(/\D/g, ''))} />
          {kind === 'sim' && <input className="m-input" style={{ width: 90 }} inputMode="decimal" aria-label="Simulated balance"
            value={balance} onChange={e => setBalance(e.target.value.replace(/[^\d.]/g, ''))} />}
          <button className="m-btn primary" disabled={stale} onClick={start}>Start</button>
        </>
      ))}
      {extra}
      {state?.error && <span className="m-error" style={{ fontSize: 12, flexBasis: '100%' }}>{state.error}</span>}
    </>
  );
}

export default function EnginesModule() {
  const { data: machines, control, demo, error, reload } = useMachines();
  const { msg, send } = useControl(reload);
  const engines = useMemo(() => (machines ?? []).filter(m => m.live_status).flatMap(m => {
    const s = m.live_status!;
    const silos = [...new Set([...(s.silos ?? []), ...Object.keys(s.engines ?? {})])].sort();
    const v1 = silos.map(silo => ({ machine: m.machine_name, stale: isStale(m), silo, states: s.engines?.[silo] ?? {},
      id: silo, engine: null as string | null, v2: null as HangarEngine | null }));
    const v2 = Object.entries(s.hangar ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([name, h]) => ({
      machine: m.machine_name, stale: isStale(m), silo: h.silo ?? '', states: {} as Record<string, EngineState>, id: `engine:${name}`, engine: name, v2: h }));
    return [...v1, ...v2];
  }), [machines]);
  const { data: siloRows } = useJson<SiloRegistryRow[]>(control ? '/api/silos' : null, 60000);
  const [creating, setCreating] = useState(false);

  // the Arcium controllers the account may use (/api/machines/status lists only those), and the picked one's engines
  const controllers = useMemo(() => (machines ?? []).map(m => m.machine_name), [machines]);
  const [controller, setController] = useController(controllers);
  const here = useMemo(() => engines.filter(e => e.machine === controller), [engines, controller]);

  const [kind, setKind] = useState<Kind>('sim');
  const [pick, setPick] = useState('');
  const open = here.find(e => `${e.machine}/${e.id}` === pick) ?? here[0] ?? null;
  const machineSilos = useMemo(() => [...new Set((siloRows ?? []).filter(r => r.machine_name === controller).map(r => r.silo_name))].sort(),
    [siloRows, controller]);
  const silo = open?.silo ?? '';
  const curve = kind === 'live' ? 'live' : 'simulated';
  const { data: nav } = useJson<{ equityCurve: Point[] }>(silo ? `/api/silos/${encodeURIComponent(silo)}/data?engineKind=${curve}&only=equity&points=600` : null, 30000);

  // Save / Load: named engine setups (the Engine Hangar's saved engines)
  const [cfg, setCfg] = useState<EngineConfig | null>(null);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [load, setLoad] = useState<EngineConfig | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const loadSaved = useCallback(() => { api<{ engines: Saved[] }>('/api/engines/hangar').then(d => setSaved(d.engines ?? [])).catch(() => {}); }, []);
  useEffect(() => { loadSaved(); }, [loadSaved]);
  async function save() {
    if (!cfg) return;
    const name = window.prompt('Save this engine setup as:', cfg.portfolio_name ? `${cfg.portfolio_name} ${kind}` : `${silo} ${kind}`)?.trim();
    if (!name) return;
    if (saved.some(s => s.name === name) && !window.confirm(`Replace the saved setup "${name}"?`)) return;
    try {
      const d = await api<{ engines: Saved[] }>('/api/engines/hangar', { method: 'POST', body: JSON.stringify({ name, config: cfg }) });
      setSaved(d.engines ?? []);
      setNote({ ok: true, text: `Saved "${name}": ${cfg.instruments.length} instruments, ${Object.keys(cfg.models).length} model assignments.` });
    } catch (e) { setNote({ ok: false, text: (e as Error).message }); }
  }
  function loadNamed(name: string) {
    const s = saved.find(x => x.name === name);
    if (!s) return;
    if (cfg?.instruments.length && !window.confirm(`Load "${name}" onto ${silo} (${kind === 'live' ? 'live' : 'simulated'})? It replaces the instruments and models shown.`)) return;
    setLoad({ ...s.config, portfolio_name: s.config.portfolio_name ?? name });
  }

  // the controller machine is sent what changed (the owner's live site only; the demo's machine is simulated)
  const dispatch = useCallback(async (command: string, flags: Record<string, unknown>) => {
    if (!control || !open) return;
    await api('/api/scripts/dispatch', { method: 'POST', body: JSON.stringify({ machine_name: open.machine, command, flags }) }).catch(() => {});
  }, [control, open]);
  const synced = useCallback((prev: EngineConfig | null, next: EngineConfig) => {
    if (!open) return;
    const sameList = prev && prev.instruments.length === next.instruments.length && prev.instruments.every((s, i) => s === next.instruments[i]);
    if (!sameList && next.instruments.length) void dispatch('apply_watchlist', { watchlist_name: next.portfolio_name ?? `${open.silo} ${next.engine_kind}`,
      silo_name: open.silo, engine_kind: next.engine_kind, instruments: next.instruments.join(',') });
    const before = prev?.models ?? {};
    for (const [k, m] of Object.entries(next.models)) {
      if (before[k]?.model_hash === m.model_hash) continue;
      void dispatch('add_model_to_silo', { model_hash: m.model_hash, catalog_source: m.catalog_source ?? '', signal_name: m.signal_name ?? '',
        model_name: (m.model_name as string) ?? m.signal_name ?? '', model_type: (m.model_type as string) ?? m.type ?? '', silo_name: open.silo, silo_key: open.silo,
        engine_kind: next.engine_kind, instrument_name: k === '*' ? '' : k, instruments: k === '*' ? next.instruments.join(',') : '', data_rate: m.data_rate ?? '' });
    }
    for (const [k, m] of Object.entries(before)) {
      if (next.models[k]) continue;                           // kept or replaced: nothing to remove
      void dispatch('remove_model_from_silo', { model_hash: m.model_hash, signal_name: m.signal_name ?? '', model_name: (m.model_name as string) ?? m.signal_name ?? '',
        silo_name: open.silo, silo_key: open.silo, engine_kind: next.engine_kind, instrument_name: k === '*' ? '' : k, data_rate: m.data_rate ?? '' });
    }
  }, [dispatch, open]);

  // the bottom tabs: the portfolio watchlist (drag a list or symbols up) and the model tracker (drag models up)
  const [tab, setTab] = useState<'portfolios' | 'models'>('portfolios');
  const [incoming, setIncoming] = useState<{ name: string; symbols: string[]; at: number } | null>(null);
  const [favorites, setFavorites] = useState<Record<string, Row[]>>({});
  const [favList, setFavList] = useState('favorites');
  useEffect(() => { api<{ favorites: Record<string, Row[]> }>('/api/models/favorites').then(d => setFavorites(d.favorites ?? {})).catch(() => {}); }, []);
  const favPost = async (row: Row, list: string, action: 'add' | 'remove') => {
    try { const d = await api<{ favorites: Record<string, Row[]> }>('/api/models/favorites', { method: 'POST', body: JSON.stringify({ list, row: normalizeModel(row), action }) }); setFavorites(d.favorites ?? {}); }
    catch (e) { setNote({ ok: false, text: (e as Error).message }); }
  };
  const favPut = async (next: Record<string, Row[]>) => {
    try { const d = await api<{ favorites: Record<string, Row[]> }>('/api/models/favorites', { method: 'PUT', body: JSON.stringify({ favorites: next }) }); setFavorites(d.favorites ?? {}); }
    catch (e) { setNote({ ok: false, text: (e as Error).message }); }
  };
  const beginDrag = (e: React.DragEvent, row: Row) => {
    const payload = JSON.stringify(normalizeModel(row));
    e.dataTransfer.setData('application/x-arcium-model', payload);
    e.dataTransfer.setData('application/json', payload);
    e.dataTransfer.effectAllowed = 'copy';
  };
  const parseDrop = (e: React.DragEvent) => {
    const raw = e.dataTransfer.getData('application/x-arcium-model') || e.dataTransfer.getData('application/json');
    try { return raw ? normalizeModel(JSON.parse(raw)) : null; } catch { return null; }
  };

  const newEngine = control && controller ? (
    <button className="m-btn" aria-expanded={creating} onClick={() => setCreating(c => !c)}>{creating ? 'Close' : 'New engine'}</button>
  ) : null;
  const form = creating && controller ? (
    <NewEngine machine={controller} silos={machineSilos} taken={here.map(e => e.engine ?? '').filter(Boolean)}
      onDone={text => { setCreating(false); setNote({ ok: true, text }); reload(); }} onError={text => setNote({ ok: false, text })} />
  ) : null;
  const forKind = saved.filter(s => (s.engine_kind === 'live' ? 'live' : 'sim') === kind);
  return (
    <Page title="Engine Hangar" intro={demo ? "The demo's engines run on a simulated machine: build a portfolio and its models here." : 'Live trades the OANDA practice account only.'}>
      <Notice msg={msg} />
      <Notice msg={note} />
      {error && <p className="m-error">{error}</p>}
      {machines && !controllers.length && <div className="m-card m-empty">No Arcium controller has been shared with this account yet.</div>}
      {controllers.length > 0 && !open && (
        <div className="eh-bar">
          <ControllerPicker names={controllers} value={controller} onChange={setController} />
          <span className="m-muted">{controller} has not reported its engines yet.</span>
          {newEngine}
        </div>
      )}
      {!open && form}
      {open && (
        <div className="eh">
          <div className="eh-bar">
            <div className="eh-mode" role="group" aria-label="Engine mode">
              {(['live', 'sim'] as const).map(k => (
                <button key={k} type="button" aria-pressed={kind === k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{k === 'live' ? 'Live' : 'Simulated'}</button>
              ))}
            </div>
            <ControllerPicker names={controllers} value={controller} onChange={setController} />
            {here.length > 1 ? (
              <select className="m-input" aria-label="Engine" value={`${open.machine}/${open.id}`} onChange={e => setPick(e.target.value)}>
                {here.map(e => <option key={`${e.machine}/${e.id}`} value={`${e.machine}/${e.id}`}>{e.engine ? `${e.engine} · ${e.silo}` : e.silo}</option>)}
              </select>
            ) : <b>{open.engine ? `${open.engine} · ${open.silo}` : open.silo}</b>}
            {open.v2 ? (
              <div className="m-row">
                <span className={`m-badge ${open.v2.running.length ? 'good' : ''}`}>{open.v2.running.length ? `running · ${open.v2.running.join(', ')}` : 'not running'}</span>
                <span className="m-muted" style={{ fontSize: 12.5 }}>backend v2 · the worker keeps it {open.v2.run ?? 'off'}{open.v2.dock ? ` · ${open.v2.dock}` : ''}</span>
                {newEngine}
              </div>
            ) : (
              <RunControls key={`${open.silo}/${kind}`} machine={open.machine} silo={open.silo} kind={kind} state={open.states[kind]}
                stale={open.stale} control={control} send={send} extra={newEngine} />
            )}
          </div>
          {form}

          <div className="eh-bar">
            <button className="m-btn" onClick={save} disabled={!cfg}>Save</button>
            <select className="m-input" aria-label="Load a saved engine setup" value="" onChange={e => loadNamed(e.target.value)} disabled={!forKind.length && !saved.length}>
              <option value="">{saved.length ? 'Load…' : 'Load (nothing saved yet)'}</option>
              {forKind.length > 0 && <optgroup label={kind === 'live' ? 'Live setups' : 'Simulated setups'}>
                {forKind.map(s => <option key={s.name} value={s.name}>{s.name} · {s.config.instruments?.length ?? 0} instruments</option>)}
              </optgroup>}
              {saved.length > forKind.length && <optgroup label={kind === 'live' ? 'Simulated setups' : 'Live setups'}>
                {saved.filter(s => !forKind.includes(s)).map(s => <option key={s.name} value={s.name}>{s.name} · {s.config.instruments?.length ?? 0} instruments</option>)}
              </optgroup>}
            </select>
          </div>

          <section className="eh-box" aria-label="NAV">
            <h2 className="eh-title">NAV value and cash balance · {open.silo} {kind === 'live' ? 'live' : 'simulated'}</h2>
            <NavChart points={nav?.equityCurve ?? []} />
          </section>

          <EnginePortfolio key={`${open.silo}-${kind}`} siloKey={open.silo} kind={kind} seed={EMPTY_SEED}
            load={load} onLoaded={() => setLoad(null)} incoming={incoming} onSynced={synced} onChange={setCfg} />

          <section className="eh-box">
            <div className="eh-tabs" role="tablist" aria-label="Portfolio watchlist and model tracker">
              {([['portfolios', 'Portfolio watchlist'], ['models', 'Model tracker']] as const).map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
              ))}
            </div>
            <div className="eh-managers">
              {tab === 'portfolios' ? (
                <WatchlistPanel key={open.silo} initialList={cfg?.portfolio_name ?? null} allowHub={control} wide
                  appliedName={cfg?.portfolio_name ?? null} onApply={(name, symbols) => setIncoming({ name, symbols, at: Date.now() })} />
              ) : (
                <ModelFavoritesPanel siloName={open.silo} siloKey={open.silo} engineKind={kind} favorites={favorites}
                  activeList={favList} setActiveList={setFavList}
                  onToggle={(row, list, add) => favPost(row, list, add ? 'add' : 'remove')}
                  onCreate={name => favPut({ ...favorites, [name]: favorites[name] ?? [] })}
                  onRemove={(row, list) => favPost(row, list, 'remove')}
                  onDropRow={(row, list) => favPost(row, list, 'add')}
                  onReplaceAll={favPut} beginDrag={beginDrag} parseDrop={parseDrop} />
              )}
            </div>
          </section>
        </div>
      )}
    </Page>
  );
}
