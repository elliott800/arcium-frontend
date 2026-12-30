'use client';

import { DATA_RATES, cleanSettings, type DataRate, type EngineSettings } from '@/lib/engineSettings';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

// The engine's loaded portfolio, under its NAV chart: one row per instrument with the model it trades (its own, or
// the "All instruments" model). Drop a symbol or a whole portfolio from the Portfolios manager onto it to add
// instruments; drop a model onto an instrument's row, or onto "All instruments". Changes save on the site at once
// (/api/engines/config) and are then sent to the laptop by the page (onSynced). The Engine Hangar's Save keeps a
// named copy and Load puts one back (the load prop). onChange reports the current setup to the page.

export interface EngineModel { model_hash: string; signal_name: string; catalog_source?: string; data_rate?: string; type?: string; oos_sr?: number | null; [k: string]: unknown }
export interface EngineConfig { silo_key: string; engine_kind: 'sim' | 'live'; portfolio_name: string | null; instruments: string[]; models: Record<string, EngineModel>; settings?: EngineSettings; updated_at?: string | null }
interface Info { symbol: string; asset_class: string; tags: string[] }

export const LIST_DRAG = 'application/x-arcium-list';     // { name, symbols } from the Portfolios manager
const SHORT: Record<string, string> = { stock: 'Stock', commodity: 'Cmdty', currency: 'FX', realestate: 'RE', bond: 'Bond', crypto: 'Crypto', other: '–' };
/** The instruments a model was trained on (the catalog's instruments list), as a list. */
export function trainedOn(m?: EngineModel | null): string[] {
  if (!m) return [];
  const raw = (m as Record<string, unknown>).instruments_json ?? (m as Record<string, unknown>).instruments;
  let list: unknown = raw;
  if (typeof raw === 'string') { try { list = JSON.parse(raw); } catch { list = raw.split(','); } }
  return (Array.isArray(list) ? list : []).map(x => String(x).trim()).filter(Boolean);
}

const modelName = (m?: EngineModel | null) => (m ? String(m.signal_name ?? m.model_name ?? m.model_hash).slice(0, 40) : '');
const sameModel = (a?: EngineModel | null, b?: EngineModel | null) => (a?.model_hash ?? null) === (b?.model_hash ?? null);

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error || `${r.status}`);
  return d as T;
}

/** What one drop carries: a model, a whole portfolio, or symbols. */
function readDrop(e: React.DragEvent): { model?: EngineModel; list?: { name: string; symbols: string[] }; symbols?: string[] } {
  const list = e.dataTransfer.getData(LIST_DRAG);
  if (list) { try { const l = JSON.parse(list); if (Array.isArray(l.symbols)) return { list: l }; } catch { /* not a list */ } }
  const json = e.dataTransfer.getData('application/json');
  if (json) { try { const m = JSON.parse(json); if (m?.model_hash || m?.blob_hash) return { model: { ...m, model_hash: m.model_hash ?? m.blob_hash } }; } catch { /* not a model */ } }
  const text = e.dataTransfer.getData('text/plain').trim();
  if (text && !text.startsWith('{')) return { symbols: text.split(/[\s,;]+/).map(s => s.toUpperCase()).filter(Boolean) };
  return {};
}

export default function EnginePortfolio({ siloKey, kind, seed, load, onLoaded, incoming, onSynced, onChange, fixedRate }: {
  siloKey: string;
  fixedRate?: string | null;                     // an engine that runs its own components: its data rate is set by the engine
  kind: 'sim' | 'live';
  seed: { name: string | null; instruments: string[]; models: Record<string, EngineModel> };   // used when nothing is saved yet
  load?: EngineConfig | null;                    // a Hangar engine to load onto this one
  onLoaded?: () => void;
  incoming?: { name: string; symbols: string[]; at: number } | null;   // "Load into engine" from the Portfolios manager
  onSynced: (prev: EngineConfig | null, next: EngineConfig) => void;   // send the laptop what changed
  onChange?: (cfg: EngineConfig | null) => void;   // the setup shown, for the page's Save
}) {
  const [cfg, setCfg] = useState<EngineConfig | null>(null);
  const [info, setInfo] = useState<Map<string, Info>>(new Map());
  const [over, setOver] = useState<string | null>(null);        // '' = the table, '*' = all instruments, else a symbol
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // the engine's one data rate (its settings): every instrument and model on it uses it
  const rate: DataRate = cleanSettings(cfg?.settings, kind).data_rate;
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState('');
  const [view, setView] = useState<'all' | 'with' | 'without'>('all');
  // the watchlists this engine can take: every symbol has data at its rate, one asset class (the portfolio's, once
  // it holds instruments). Lists that fail are hidden; the picker says how many.
  const [lists, setLists] = useState<{ id: string; name: string; symbols: string[] }[] | null>(null);
  const [known, setKnown] = useState<Map<string, { rates: string[]; asset_class: string }>>(new Map());
  useEffect(() => {
    let alive = true;
    (async () => {
      const got = await api<{ portfolios: { id: string; name: string; symbols: string[] }[] }>('/api/portfolios?scope=all')
        .catch(() => api<{ portfolios: { id: string; name: string; symbols: string[] }[] }>('/api/portfolios?scope=mine')).catch(() => ({ portfolios: [] }));
      const ls = got.portfolios.filter(l => l.symbols.length);
      const all = [...new Set(ls.flatMap(l => l.symbols))];
      const m = new Map<string, { rates: string[]; asset_class: string }>();
      for (let i = 0; i < all.length; i += 1000) {
        const d = await api<{ found: { symbol: string; rates: string[]; asset_class: string }[] }>('/api/instruments/resolve',
          { method: 'POST', body: JSON.stringify({ text: all.slice(i, i + 1000).join(',') }) }).catch(() => ({ found: [] }));
        for (const h of d.found) m.set(h.symbol, { rates: h.rates ?? [], asset_class: h.asset_class });
      }
      if (alive) { setKnown(m); setLists(ls); }
    })();
    return () => { alive = false; };
  }, []);
  const portfolioClass = useMemo(() => {
    const cs = new Set((cfg?.instruments ?? []).map(sym => known.get(sym)?.asset_class).filter(Boolean));
    return cs.size === 1 ? [...cs][0]! : null;
  }, [cfg?.instruments, known]); // eslint-disable-line react-hooks/exhaustive-deps
  const valid = useMemo(() => (lists ?? []).filter(l => {
    const cls = new Set<string>();
    for (const sym of l.symbols) {
      const k = known.get(sym);
      if (!k || !k.rates.includes(rate)) return false;
      cls.add(k.asset_class);
    }
    return cls.size === 1 && (!portfolioClass || cls.has(portfolioClass));
  }), [lists, known, rate, portfolioClass]);
  const seedRef = useRef(seed);
  seedRef.current = seed;
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  useEffect(() => { changeRef.current?.(cfg); }, [cfg]);

  useEffect(() => {
    let alive = true;
    setCfg(null);
    api<{ config: EngineConfig | null }>(`/api/engines/config?silo_key=${encodeURIComponent(siloKey)}&kind=${kind}`)
      .then(d => {
        if (!alive) return;
        const s = seedRef.current;
        setCfg(d.config ?? { silo_key: siloKey, engine_kind: kind, portfolio_name: s.name, instruments: s.instruments, models: s.models });
      })
      .catch(e => { if (alive) setMsg({ ok: false, text: e.message }); });
    return () => { alive = false; };
  }, [siloKey, kind]);

  const save = useCallback(async (next: EngineConfig, note: string) => {
    const prev = cfg;
    setCfg(next);                                              // at once; the server's copy follows
    setSaving(true); setMsg(null);
    try {
      const d = await api<{ config: EngineConfig }>('/api/engines/config', { method: 'PUT', body: JSON.stringify(next) });
      setCfg(d.config);
      onSynced(prev, d.config);
      setMsg({ ok: true, text: `${note} Saved; the laptop applies it in the background.` });
    } catch (e) {
      setCfg(prev);
      setMsg({ ok: false, text: (e as Error).message });
    } finally { setSaving(false); }
  }, [cfg, onSynced]);

  // a Hangar engine to load
  useEffect(() => {
    if (!load || !cfg) return;
    save({ ...load, silo_key: siloKey, engine_kind: kind }, `Loaded "${load.portfolio_name ?? 'engine'}" from the hangar.`);
    onLoaded?.();
  }, [load, cfg === null]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (incoming && cfg) loadList(incoming, false); }, [incoming?.at, cfg === null]); // eslint-disable-line react-hooks/exhaustive-deps

  // classes for the rows
  const key = (cfg?.instruments ?? []).join(',');
  useEffect(() => {
    const missing = (cfg?.instruments ?? []).filter(s => !info.has(s));
    if (!missing.length) return;
    api<{ found: Info[] }>('/api/instruments/resolve', { method: 'POST', body: JSON.stringify({ text: missing.slice(0, 2000).join(',') }) })
      .then(d => setInfo(m => { const n = new Map(m); for (const h of d.found) n.set(h.symbol, h); return n; })).catch(() => {});
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  function addSymbols(symbols: string[], name?: string) {
    if (!cfg) return;
    const add = symbols.filter(s => !cfg.instruments.includes(s));
    if (!add.length) { setMsg({ ok: true, text: 'Already in the portfolio.' }); return; }
    save({ ...cfg, portfolio_name: name && !cfg.instruments.length ? name : cfg.portfolio_name ?? name ?? null, instruments: [...cfg.instruments, ...add] },
         add.length === 1 ? `Added ${add[0]}.` : `Added ${add.length} instruments${name ? ` from ${name}` : ''}.`);
  }
  function loadList(list: { name: string; symbols: string[] }, ask = true) {
    if (!cfg) return;
    if (ask && cfg.instruments.length && !window.confirm(`Replace the engine's ${cfg.instruments.length} instruments with "${list.name}" (${list.symbols.length})? Cancel adds them instead.`)) {
      addSymbols(list.symbols, list.name);
      return;
    }
    const keep: Record<string, EngineModel> = {};
    for (const [k, m] of Object.entries(cfg.models)) if (k === '*' || list.symbols.includes(k)) keep[k] = m;
    save({ ...cfg, portfolio_name: list.name, instruments: [...new Set(list.symbols)], models: keep }, `Loaded portfolio "${list.name}".`);
  }
  function setRate(next: DataRate) {
    if (!cfg) return;
    const settings = { ...cleanSettings(cfg.settings, kind), data_rate: next };
    const models: Record<string, EngineModel> = {};
    const dropped: string[] = [];
    for (const [k, m] of Object.entries(cfg.models)) {
      if (m.data_rate && m.data_rate !== next) dropped.push(k === '*' ? 'all instruments' : k); else models[k] = m;
    }
    if (dropped.length && !window.confirm(`Models at another rate come off ${dropped.length === 1 ? dropped[0] : `${dropped.length} instruments`}. Set the engine to ${next}?`)) return;
    save({ ...cfg, settings, models }, `Engine data rate: ${next}${dropped.length ? ` (models removed from ${dropped.join(', ')})` : ''}.`);
  }
  function setModel(target: string, model: EngineModel | null) {
    if (!cfg) return;
    if (model?.data_rate && model.data_rate !== rate) {
      setMsg({ ok: false, text: `${modelName(model)} runs at ${model.data_rate}; this engine trades ${rate}. Pick a ${rate} model or change the engine's data rate.` });
      return;
    }
    const models = { ...cfg.models };
    if (model) models[target] = model; else delete models[target];
    save({ ...cfg, models }, model ? `${modelName(model)} → ${target === '*' ? 'every instrument' : target}.` : `Model removed from ${target === '*' ? 'every instrument' : target}.`);
  }
  function removeSymbol(s: string) {
    if (!cfg) return;
    const models = { ...cfg.models };
    delete models[s];
    save({ ...cfg, instruments: cfg.instruments.filter(x => x !== s), models }, `Removed ${s}.`);
  }

  function drop(e: React.DragEvent, target: string) {
    e.preventDefault(); e.stopPropagation(); setOver(null);
    const d = readDrop(e);
    if (d.model) return setModel(target === '' ? '*' : target, d.model);
    if (d.list) return loadList(d.list);
    if (d.symbols?.length) return addSymbols(d.symbols);
  }
  const dragProps = (target: string) => ({
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; setOver(target); },
    onDragLeave: (e: React.DragEvent) => { e.stopPropagation(); setOver(o => (o === target ? null : o)); },
    onDrop: (e: React.DragEvent) => drop(e, target),
  });

  const rows = useMemo(() => {
    const term = q.trim().toUpperCase();
    return (cfg?.instruments ?? []).filter(s => !term || s.includes(term))
      .filter(s => view === 'all' || (view === 'with' ? !!(cfg?.models[s] ?? cfg?.models['*']) : !(cfg?.models[s] ?? cfg?.models['*'])));
  }, [cfg, q, view]);
  const all = cfg?.models['*'] ?? null;

  return (
    <section className={`ep${over === '' ? ' over' : ''}`} aria-label="Engine portfolio" {...dragProps('')}>
      <div className="ep-head">
        <select className="ep-view ep-lists" value="" disabled={!cfg || saving || !lists} aria-label="Load a watchlist into the engine portfolio"
          title={lists ? `${valid.length} of ${lists.length} watchlists fit this engine (data at ${rate}${portfolioClass ? `, ${SHORT[portfolioClass] ?? portfolioClass}` : ''}, one asset class)` : undefined}
          onChange={e => { const l = valid.find(x => x.id === e.target.value); if (l) loadList(l); }}>
          <option value="">{!lists ? 'Watchlists…' : valid.length ? `Load a watchlist (${valid.length})` : `No watchlist fits (${rate} data)`}</option>
          {valid.map(l => <option key={l.id} value={l.id}>{l.name} · {l.symbols.length}</option>)}
        </select>
        <input className="ep-find" value={q} onChange={e => setQ(e.target.value)} placeholder="Find" aria-label="Find an instrument in the engine portfolio" />
        <select value={view} onChange={e => setView(e.target.value as 'all' | 'with' | 'without')} aria-label="Show instruments" className="ep-view">
          <option value="all">All instruments</option>
          <option value="with">With a model</option>
          <option value="without">Without a model</option>
        </select>
        <div className="p-dash-section-title" style={{ margin: '0 0 0 6px' }}>Engine portfolio</div>
        <span className="ep-name">{cfg?.portfolio_name ?? (cfg?.instruments.length ? 'custom' : '')}</span>
        <span className="ep-count">{cfg ? `${cfg.instruments.length} instrument${cfg.instruments.length === 1 ? '' : 's'}` : 'Loading…'}</span>
        {fixedRate ? (
          <span className="ep-rate" title="This engine runs its own components: its data rate is set by the engine on its machine">
            Data rate <b className="ep-rate-fixed">{fixedRate}</b> <span className="ep-rate-note">set by the engine</span>
          </span>
        ) : (
          <label className="ep-rate" title="The engine's one data rate: every instrument and model on it uses it">
            Data rate{' '}
            <select value={rate} disabled={!cfg || saving} onChange={e => setRate(e.target.value as DataRate)} aria-label="Engine data rate">
              {DATA_RATES.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
        )}
        {saving && <span className="ep-saving">saving…</span>}
      </div>

      <div className={`ep-all${over === '*' ? ' over' : ''}`} {...dragProps('*')}>
        <span className="ep-all-label">All instruments</span>
        {all ? (<>
          <span className="ep-model" title={all.catalog_source ?? ''}>{modelName(all)}</span>
          <span className="ep-meta">{rate}{all.oos_sr != null ? ` · OOS ${Number(all.oos_sr).toFixed(2)}` : ''}</span>
          <button type="button" className="fx-x" aria-label="Remove the all-instruments model" onClick={() => setModel('*', null)}>×</button>
        </>) : <span className="ep-hint">Drop a model here to trade it on every instrument</span>}
      </div>

      <div className="ep-scroll">
        <table className="fx-ftable ep-table">
          <thead><tr><th scope="col"><button type="button" tabIndex={-1}>Instrument</button></th><th scope="col"><button type="button" tabIndex={-1}>Class</button></th>
            <th scope="col"><button type="button" tabIndex={-1}>Model</button></th><th scope="col"><button type="button" tabIndex={-1}>Rate</button></th><th scope="col" className="num"><button type="button" tabIndex={-1}>OOS</button></th><th scope="col" aria-label="Remove" /></tr></thead>
          <tbody>
            {rows.map(s => {
              const own = cfg?.models[s] ?? null;
              const m = own ?? all;
              return (
                <tr key={s} className={over === s ? 'over' : ''} {...dragProps(s)}>
                  <td className="name">{s}</td>
                  <td>{SHORT[info.get(s)?.asset_class ?? 'other'] ?? '–'}</td>
                  <td className={own ? '' : 'ep-inherit'} title={m?.catalog_source ?? ''}>
                    {m ? <>{own ? '' : '↳ '}{modelName(m)}
                      {trainedOn(m).length > 0 && <span className="ep-trained" title={trainedOn(m).join(', ')}>
                        trained on {trainedOn(m).length}: {trainedOn(m).slice(0, 4).join(', ')}{trainedOn(m).length > 4 ? ` +${trainedOn(m).length - 4}` : ''}</span>}</> : <span className="ep-hint">drop a model</span>}
                    {own && !sameModel(own, all) && <button type="button" className="fx-x" aria-label={`Remove ${s}'s own model`} onClick={() => setModel(s, null)}>×</button>}
                  </td>
                  <td>{rate}</td>
                  <td className="num">{m?.oos_sr != null ? Number(m.oos_sr).toFixed(2) : '–'}</td>
                  <td className="acts"><button type="button" className="fx-x" aria-label={`Remove ${s} from the engine`} onClick={() => removeSymbol(s)}>×</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {cfg && !cfg.instruments.length && <p className="fx-favs-empty">Empty: load a watchlist above, or open Watchlists and models below to drag in symbols, then models.</p>}
      </div>
      {msg && <p className={`wp-msg${msg.ok ? '' : ' err'}`} role="status">{msg.text}</p>}
    </section>
  );
}
