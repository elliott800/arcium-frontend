'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import ModelListStar, { modelKey } from './ModelListStar';
import { trainedOn } from './EnginePortfolio';

// How a model's training instruments relate to the engine's portfolio:
//   all   it was trained on every portfolio instrument
//   some  it was trained on some of them (not all)
//   none  it was trained on none of them
//   similar  at least half the portfolio and its training set overlap (Jaccard >= 0.5)
export type ScopeFilter = 'any' | 'all' | 'some' | 'none' | 'similar';
export function scopeOf(model: unknown, portfolio: string[]): Exclude<ScopeFilter, 'any'> | 'unknown' {
  const tr = new Set(trainedOn(model as never));
  if (!tr.size) return 'unknown';
  const port = new Set(portfolio);
  const inter = [...port].filter(x => tr.has(x)).length;
  if (inter === 0) return 'none';
  if (port.size && inter === port.size && [...port].every(x => tr.has(x))) return 'all';
  const union = new Set([...port, ...tr]).size;
  if (union && inter / union >= 0.5) return 'similar';
  return 'some';
}

// Model favourites beside the Optimizer, Live and Simulated views, managed like the Portfolio Maker: lists you
// create, rename and delete; a table you sort by clicking a column; find; tick several to remove; ★ a model in or
// out of any list; drag models in (from the results or the catalog) and out (onto an engine's models).
// "All models" at the top of the list picker is the whole catalog (this silo's or every silo's): build lists
// straight from it by ★, or tick several and add them to a list in one go.

const COLS = [
  { key: 'name', label: 'Model' }, { key: 'data_rate', label: 'Rate' }, { key: 'instrument_name', label: 'Inst' },
  { key: 'oos_sr', label: 'OOS', num: true }, { key: 'ins_sr', label: 'INS', num: true }, { key: 'current_sharpe', label: 'Cur', num: true },
] as const;
type ColKey = typeof COLS[number]['key'];

const num = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const fmt = (v: unknown) => { const n = num(v); return n === null ? '–' : n.toFixed(2); };
const nameOf = (r: any) => String(r.signal_name ?? r.model_name ?? '');
const instOf = (r: any) => (r.instrument_name && r.instrument_name !== '__global__' ? String(r.instrument_name) : 'all');
const ALL = '__all__';
const normSilo = (s: string) => s.toLowerCase().replace(/[\s_]+/g, ' ').trim();

export default function ModelFavoritesPanel({ siloName, siloKey, engineKind = 'sim', favorites, activeList, setActiveList, onToggle, onCreate, onRemove, onDropRow, onReplaceAll, beginDrag, parseDrop }: {
  siloName?: string;                           // the All container starts on this silo's models
  siloKey?: string;                            // the engine whose portfolio the trained-on filter compares with
  engineKind?: 'sim' | 'live';
  favorites: Record<string, any[]>;
  activeList: string;
  setActiveList: (l: string) => void;
  onToggle: (row: any, list: string, add: boolean) => void;
  onCreate: (name: string) => Promise<void> | void;
  onRemove: (row: any, list: string) => void;
  onDropRow: (row: any, list: string) => void;
  onReplaceAll: (favorites: Record<string, any[]>) => Promise<void> | void;   // rename / delete / remove several
  beginDrag: (e: React.DragEvent, row: any) => void;
  parseDrop: (e: React.DragEvent) => any;
}) {
  const [sort, setSort] = useState<{ col: ColKey; desc: boolean }>({ col: 'oos_sr', desc: true });
  const [over, setOver] = useState(false);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState(false);
  const [portfolio, setPortfolio] = useState<string[]>([]);
  const [fscope, setFscope] = useState<ScopeFilter>('any');
  useEffect(() => {
    if (!siloKey) return;
    fetch(`/api/engines/config?silo_key=${encodeURIComponent(siloKey)}&kind=${engineKind}`, { cache: 'no-store' })
      .then(r => r.json()).then(d => setPortfolio(Array.isArray(d?.config?.instruments) ? d.config.instruments : [])).catch(() => setPortfolio([]));
  }, [siloKey, engineKind]);
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [catalog, setCatalog] = useState<any[] | null>(null);
  const [allSilos, setAllSilos] = useState(!siloName);
  const [target, setTarget] = useState('favorites');
  const lists = [...new Set(['favorites', ...Object.keys(favorites)])];
  const list = activeList === ALL || lists.includes(activeList) ? activeList : 'favorites';
  const isAll = list === ALL;

  const loadCatalog = useCallback(() => {
    fetch('/api/catalogs?table=stats&source=__all__', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : []))
      .then(d => setCatalog(Array.isArray(d) ? d : []))
      .catch(() => setCatalog([]));
  }, []);
  useEffect(() => {
    if (!isAll) return;
    loadCatalog();
    const t = setInterval(loadCatalog, 60000);
    return () => clearInterval(t);
  }, [isAll, loadCatalog]);
  useEffect(() => { if (!lists.includes(target)) setTarget('favorites'); }, [lists.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    let all: any[] = isAll ? (catalog ?? []) : Array.isArray(favorites[list]) ? favorites[list] : [];
    if (isAll && !allSilos && siloName) all = all.filter(r => normSilo(String(r.catalog_source ?? '')).includes(normSilo(siloName)));
    const term = q.trim().toLowerCase();
    if (fscope !== 'any' && portfolio.length) all = all.filter(r => scopeOf(r, portfolio) === fscope);
    const shown = term ? all.filter(r => `${nameOf(r)} ${r.instrument_name ?? ''} ${r.data_rate ?? ''} ${r.catalog_source ?? ''}`.toLowerCase().includes(term)) : all;
    const c = COLS.find(x => x.key === sort.col)!;
    const val = (r: any) => c.key === 'name' ? nameOf(r) : c.key === 'instrument_name' ? instOf(r) : 'num' in c ? num(r[c.key]) : String(r[c.key] ?? '');
    return [...shown].sort((a, b) => {
      const x = val(a), y = val(b);
      const d = 'num' in c ? ((x as number | null) ?? -Infinity) - ((y as number | null) ?? -Infinity) : String(x).localeCompare(String(y));
      return sort.desc ? -d : d;
    }).slice(0, isAll ? 500 : undefined);
  }, [favorites, list, sort, q, isAll, catalog, allSilos, siloName, fscope, portfolio]);

  async function create() {
    const n = newName.trim();
    if (!n) return;
    await onCreate(n);
    setActiveList(n);
    setNewName('');
  }
  async function rename(to: string) {
    setRenaming(false);
    if (isAll) return;
    to = to.trim();
    if (!to || to === list || favorites[to]) return;
    const next: Record<string, any[]> = {};
    for (const [k, v] of Object.entries(favorites)) next[k === list ? to : k] = v;
    if (!(list in favorites)) next[to] = [];
    await onReplaceAll(next);
    setActiveList(to);
  }
  async function remove() {
    if (isAll) return;
    if (list === 'favorites' && !(favorites[list] ?? []).length) return;
    if (!window.confirm(`Delete the list "${list}"? The models stay in the catalog.`)) return;
    const next = { ...favorites };
    delete next[list];
    await onReplaceAll(next);
    setActiveList('favorites');
  }
  async function addPicked() {
    const have = new Set((favorites[target] ?? []).map(modelKey));
    const add = rows.filter(r => picked.has(modelKey(r)) && !have.has(modelKey(r)));
    await onReplaceAll({ ...favorites, [target]: [...(favorites[target] ?? []), ...add] });
    setPicked(new Set());
  }
  async function removePicked() {
    const keep = (favorites[list] ?? []).filter(r => !picked.has(modelKey(r)));
    await onReplaceAll({ ...favorites, [list]: keep });
    setPicked(new Set());
  }

  return (
    <aside className="fx-favs" aria-label="Model favourites">
      <div className="fx-favs-head">
        <span className="fx-favs-title">Model favourites</span>
        {renaming ? (
          <input autoFocus defaultValue={list} aria-label="New list name" maxLength={40}
            onBlur={e => rename(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') rename(e.currentTarget.value); if (e.key === 'Escape') setRenaming(false); }} />
        ) : (
          <select value={list} onChange={e => { setActiveList(e.target.value); setPicked(new Set()); }} aria-label="Favourites list">
            <option value={ALL}>All models{catalog ? ` (${catalog.length})` : ''}</option>
            {lists.map(l => <option key={l} value={l}>{l} ({Array.isArray(favorites[l]) ? favorites[l].length : 0})</option>)}
          </select>
        )}
      </div>
      <div className="fx-favs-tools fx-favs-collection">
        {isAll ? (
          siloName ? (
            <div className="fx-seg" role="group" aria-label="Which models">
              <button type="button" aria-pressed={!allSilos} className={!allSilos ? 'on' : ''} onClick={() => setAllSilos(false)}>This silo</button>
              <button type="button" aria-pressed={allSilos} className={allSilos ? 'on' : ''} onClick={() => setAllSilos(true)}>All silos</button>
            </div>
          ) : null
        ) : (
          <div className="fx-favs-menu-wrap">
            <button type="button" className="fx-mini" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(m => !m)}>⋯</button>
            {menu && (
              <div className="fx-favs-menu" role="menu">
                <button type="button" role="menuitem" onClick={() => { setMenu(false); setRenaming(true); }}>Rename “{list}”</button>
                <button type="button" role="menuitem" className="danger" onClick={() => { setMenu(false); remove(); }}>Delete “{list}”</button>
              </div>
            )}
          </div>
        )}
        {adding ? (
          <form className="fx-favs-new" onSubmit={e => { e.preventDefault(); create().then(() => setAdding(false)); }}>
            <input autoFocus value={newName} onChange={e => setNewName(e.target.value)} placeholder="New list name" aria-label="New list name" maxLength={40}
              onKeyDown={e => { if (e.key === 'Escape') { setAdding(false); setNewName(''); } }} />
            <button type="submit" className="fx-mini" disabled={!newName.trim()}>Create</button>
          </form>
        ) : (
          <button type="button" className="fx-mini" onClick={() => setAdding(true)}>+ New list</button>
        )}
      </div>
      <div className="fx-favs-tools">
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a model, rate or instrument" aria-label="Find a favourite" />
        <select value={fscope} onChange={e => setFscope(e.target.value as ScopeFilter)} aria-label="Trained on"
          title={portfolio.length ? `Compared with the engine's ${portfolio.length} portfolio instruments` : 'Pick an engine with a portfolio to filter by what models were trained on'}>
          <option value="any">Trained on: any</option>
          <option value="all" disabled={!portfolio.length}>Trained on: all portfolio</option>
          <option value="some" disabled={!portfolio.length}>Trained on: some of portfolio</option>
          <option value="similar" disabled={!portfolio.length}>Similar to portfolio</option>
          <option value="none" disabled={!portfolio.length}>Trained on: none of portfolio</option>
        </select>
        {isAll ? (<>
          <select value={target} onChange={e => setTarget(e.target.value)} aria-label="Add ticked models to list">
            {lists.map(l => <option key={l} value={l}>to {l}</option>)}
          </select>
          <button type="button" className="fx-mini" disabled={picked.size === 0} onClick={addPicked}>Add {picked.size || ''}</button>
        </>) : (
          <button type="button" className="fx-mini" disabled={picked.size === 0} onClick={removePicked}>Remove {picked.size || ''}</button>
        )}
      </div>
      <div className={`fx-favs-list${over ? ' over' : ''}`}
        onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); const r = parseDrop(e); if (r) onDropRow(r, isAll ? target : list); }}>
        <table className="fx-ftable">
          <thead>
            <tr>
              <th scope="col" aria-label="Select" />
              {COLS.map(c => (
                <th key={c.key} scope="col" aria-sort={sort.col === c.key ? (sort.desc ? 'descending' : 'ascending') : 'none'} className={'num' in c ? 'num' : ''}>
                  <button type="button" onClick={() => setSort(s => ({ col: c.key, desc: s.col === c.key ? !s.desc : 'num' in c }))}>
                    {c.label}{sort.col === c.key ? (sort.desc ? '▾' : '▴') : ''}
                  </button>
                </th>
              ))}
              <th scope="col" aria-label="Lists" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const k = modelKey(r);
              return (
                <tr key={`${k}-${i}`} draggable onDragStart={e => beginDrag(e, r)} title={`${nameOf(r)} · ${r.catalog_source ?? ''} — drag onto an engine's models`}>
                  <td><input type="checkbox" aria-label={`Select ${nameOf(r)}`} checked={picked.has(k)}
                    onChange={e => setPicked(p => { const n = new Set(p); if (e.target.checked) n.add(k); else n.delete(k); return n; })} /></td>
                  <td className="name">{nameOf(r) || '–'}</td>
                  <td>{r.data_rate || '–'}</td>
                  <td>{instOf(r)}</td>
                  <td className="num">{fmt(r.oos_sr)}</td>
                  <td className="num">{fmt(r.ins_sr)}</td>
                  <td className="num">{fmt(r.current_sharpe)}</td>
                  <td className="acts"><ModelListStar row={r} favorites={favorites} onToggle={(l, add) => onToggle(r, l, add)} onCreate={onCreate} />
                    {!isAll && <button type="button" className="fx-x" aria-label={`Remove ${nameOf(r)} from ${list}`} onClick={() => onRemove(r, list)}>×</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && <p className="fx-favs-empty">{q ? 'None match.'
          : isAll ? (catalog === null ? 'Loading the catalog…' : allSilos || !siloName ? 'No models synced yet.' : 'No models for this silo yet: try All silos.')
          : `Drag models here, or ★ them into "${list}" from All models.`}</p>}
      </div>
    </aside>
  );
}
