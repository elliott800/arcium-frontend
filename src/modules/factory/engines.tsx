'use client';

// The Engine Hangar: a grid of engine cards, one per engine on each controller the account may use (status, return,
// worst drop, a small NAV chart, Start/Stop); a card opens the engine. The open engine shows, top to bottom: Live or
// Simulated with its run controls; its NAV and cash balance curves; and, for a silo engine, Save and Load a named
// setup, the engine portfolio (instruments and the model each trades, built by drag and drop) and the Portfolio
// watchlist and Model tracker to drag from. A backend v2 engine is set up by its components on the machine, so it
// shows its curves and run state only. A setup saves on the site at once (/api/engines/config) and, on the owner's live site,
// is sent to the controller machine in the background (apply_watchlist, add_model_to_silo, remove_model_from_silo).
// Live runs only on the OANDA practice account: the backend refuses anything else.
// The Arcium controller drop-down picks the machine (one the account may use) whose engines are listed. New engine
// (the owner) creates one for a silo on that machine: the hangar_create command (controller/scripts/hangar_create.py)
// deploys a backend v2 engine from the frozen engine, or adds a v1 silo's engines to the launcher's list.
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Notice, Page, ago, useJson } from '@/ui/kit';

// chart values with thousands separators and 2 decimals (NAV, cash)
const money = (v: number | null | undefined) => v == null ? '–' : v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
import { isStale, useControl, useMachines, type EngineState, type HangarEngine } from './machine';
import type { SiloRegistryRow } from '@/lib/api-types';
import EnginePortfolio, { type EngineConfig, type EngineModel } from '@/legacy/factory/EnginePortfolio';
import ModelFavoritesPanel from '@/legacy/factory/ModelFavoritesPanel';
import WatchlistPanel from '@/legacy/factory/WatchlistPanel';
import '@/legacy/factory/portfolio.css';
// an engine's positions and orders (owner only): a private panel, loaded from the private backend at deploy
const EnginePositions = dynamic(() => import('@private-panels/positions'), { ssr: false });

type Kind = 'sim' | 'live';
interface Point { cycle_time: string; equity: number | null; balance: number | null }
interface Saved { name: string; silo_key: string; engine_kind: string; config: EngineConfig; updated_at?: string }
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- catalog rows carry whatever stat columns the optimizer stored
type Row = Record<string, any>;

const NAV_C = '#2563eb', IS_C = '#94a3b8';   // NAV, NAV in sample (before oos_start)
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

// ── the NAV chart, in the study-report style: growth of 100 on a log scale (linear for short, flat curves), the in-sample
// part grey and out of sample navy with a dashed split line, the end value labelled at the line's end, and a stats box
// (all days and active days only, the out-of-sample figures when there is a split). Hover for the date, index and NAV. ──
const OOS_C = '#1f3a73', IS_LINE = '#9aa3af', BENCH_C = '#d97706';   // engine (out of sample / in sample), benchmark
const DAY = 86_400_000;
// two decimals near the start (a new live record moves by hundredths), one under 1,000, none above
const fmtIdx = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: v < 200 ? 2 : v < 1000 ? 1 : 0 });
const fpct = (v: number | null, signed = false) => v == null || !Number.isFinite(v) ? '–' : `${signed && v > 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;
const fnum = (v: number | null) => v == null || !Number.isFinite(v) ? '–' : v.toFixed(2);

type Perf = { years: number; active: number | null; end: number; cagr: number | null; sharpe: number | null; vol: number | null; mdd: number };
/** Performance of returns rs over `years`, per-year scaling ppy (points per year). */
function perf(rs: number[], years: number, ppy: number): Perf {
  let v = 1, peak = 1, mdd = 0;
  for (const r of rs) { v *= 1 + r; peak = Math.max(peak, v); mdd = Math.min(mdd, v / peak - 1); }
  const n = rs.length, mean = n ? rs.reduce((a, b) => a + b, 0) / n : 0;
  const sd = n > 1 ? Math.sqrt(rs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  return { years, active: null, end: v * 100, cagr: years > 0.05 ? v ** (1 / years) - 1 : null,
    sharpe: sd > 0 ? (mean / sd) * Math.sqrt(ppy) : null, vol: sd > 0 ? sd * Math.sqrt(ppy) : null, mdd };
}

type Bench = { symbol: string; points: [number, number][] };
/** A benchmark's daily closes from /api/benchmark (QQQ), drawn on the same chart rebased to the engine's start. */
function useBench(symbol: string) {
  const { data } = useJson<Bench>(`/api/benchmark?symbol=${symbol}`, 3_600_000);
  return data?.points?.length ? data : null;
}

function NavChart({ points, oosStart, title, simulated, bench }: { points: Point[]; oosStart?: string | null; title: string; simulated: boolean; bench?: Bench | null }) {
  const [hover, setHover] = useState<number | null>(null);
  const [showStats, setShowStats] = useState(true);
  const ref = useRef<SVGSVGElement>(null);
  const pts = useMemo(() => points.map(p => ({ t: new Date(p.cycle_time).getTime(), nav: (p.equity ?? p.balance) as number, cash: p.balance }))
    .filter(p => Number.isFinite(p.t) && p.nav != null && p.nav > 0).sort((a, b) => a.t - b.t), [points]);

  const m = useMemo(() => {
    if (pts.length < 2) return null;
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t, v0 = pts[0].nav;
    const idx = pts.map(p => (p.nav / v0) * 100);
    const years = Math.max((t1 - t0) / (365.25 * DAY), 1e-9);
    const ppy = (pts.length - 1) / years;
    const rs = idx.slice(1).map((v, i) => v / idx[i] - 1);
    const act = rs.filter(r => Math.abs(r) > 1e-12);
    const all = perf(rs, years, ppy);
    const active = { ...perf(act, act.length / ppy, ppy), active: rs.length ? act.length / rs.length : null };
    const tOos = oosStart ? Date.parse(`${oosStart}T00:00:00Z`) : NaN;
    const split = Number.isFinite(tOos) && tOos > t0 && tOos < t1;
    // the in-sample figures (before oos_start) are the ones shown: out of sample only on request (owner, 2026-12-27)
    let ins: { all: Perf; active: Perf } | null = null;
    if (split) {
      const k = Math.max(1, pts.findIndex(p => p.t >= tOos));
      const irs = rs.slice(0, k - 1);
      const iact = irs.filter(r => Math.abs(r) > 1e-12);
      ins = { all: perf(irs, (pts[k - 1].t - t0) / (365.25 * DAY), ppy), active: perf(iact, iact.length / ppy, ppy) };
    }
    // the benchmark at each engine point: its last close on or before that time, as an index (100 = the engine's start)
    let bIdx: (number | null)[] | null = null, bPerf: Perf | null = null;
    const bp = bench?.points ?? [];
    if (bp.length) {
      let j = -1;
      const at = pts.map(p => { while (j + 1 < bp.length && bp[j + 1][0] <= p.t + DAY / 2) j++; return j >= 0 ? bp[j][1] : null; });
      const b0 = at.find(v => v != null && v > 0) ?? null;
      if (b0) {
        bIdx = at.map(v => (v != null && v > 0 ? (v / b0) * 100 : null));
        const bv = bIdx.filter((v): v is number => v != null);
        bPerf = perf(bv.slice(1).map((v, i) => v / bv[i] - 1), years, ppy);
      }
    }
    return { t0, t1, v0, idx, all, active, split, tOos, ins, bIdx, bPerf };
  }, [pts, oosStart, bench]);

  if (!m) return <p className="m-muted" style={{ margin: '24px 0' }}>{pts.length === 1
    ? `Its record has one point so far (${new Date(pts[0].t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}): the chart draws from the second, within a couple of minutes.`
    : 'No NAV synced for this engine yet: it fills in once the engine runs.'}</p>;
  const { t0, t1, v0, idx, all, active, split, tOos, ins, bIdx, bPerf } = m;
  const bVals = (bIdx ?? []).filter((v): v is number => v != null && v > 0);

  const W = 960, H = 420, L = 74, R = 78, T = 16, B = 34;
  let lo = Math.min(...idx, ...bVals, 100), hi = Math.max(...idx, ...bVals, 100);
  // at least ±0.05 of the index (±0.05% of the start): a fresh live record's small moves show, without filling the box
  if (hi - lo < 0.1) { const mid = (hi + lo) / 2; lo = mid - 0.05; hi = mid + 0.05; }
  const log = hi / lo > 2.5;
  const f = (v: number) => (log ? Math.log10(v) : v);
  const span = f(hi) - f(lo) || 1;
  const y0 = f(lo) - span * 0.06, y1 = f(hi) + span * 0.10;
  const x = (t: number) => L + ((t - t0) / Math.max(1, t1 - t0)) * (W - L - R);
  const y = (v: number) => T + (1 - (f(v) - y0) / (y1 - y0)) * (H - T - B);
  // round ticks: 1-2-5 on a log scale (finer when the range is narrow), a nice step on a linear one
  let ticks: number[] = [];
  if (log) {
    for (const ms of [[1, 2, 5], [1, 1.5, 2, 3, 5, 7], [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8]]) {
      ticks = [];
      for (let e = Math.floor(y0) - 1; e <= Math.ceil(y1); e++) for (const k of ms) ticks.push(k * 10 ** e);
      ticks = ticks.filter(v => f(v) >= y0 && f(v) <= y1);
      if (ticks.length >= 6) break;
    }
  } else {
    const raw = (y1 - y0) / 7, mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(s => s >= raw) ?? raw;
    for (let v = Math.ceil(y0 / step) * step; v <= y1; v += step) ticks.push(+v.toFixed(6));
  }
  // time axis: years for long curves (every 1, 2 or 4), months for short ones
  const yrs = (t1 - t0) / (365.25 * DAY);
  const xt: { t: number; label: string }[] = [];
  if (yrs >= 2) {
    const every = yrs > 14 ? 4 : yrs > 6 ? 2 : 1;
    for (let yr = new Date(t0).getUTCFullYear() + 1; yr <= new Date(t1).getUTCFullYear(); yr++)
      if (yr % every === 0) xt.push({ t: Date.UTC(yr, 0, 1), label: String(yr) });
  } else {
    // under two days: times (the date on the first); under two months: days; else months
    const fmt: Intl.DateTimeFormatOptions = t1 - t0 < 2 * DAY ? { hour: 'numeric', minute: '2-digit' } : t1 - t0 < 60 * DAY ? { month: 'short', day: 'numeric' } : { month: 'short', year: 'numeric' };
    for (let i = 0; i < 5; i++) {
      const t = t0 + (i / 4) * (t1 - t0);
      xt.push({ t, label: new Date(t).toLocaleString(undefined, i === 0 && fmt.hour ? { ...fmt, month: 'short', day: 'numeric' } : fmt) });
    }
  }
  const path = (from: number, to: number) => idx.slice(from, to + 1).map((v, i) => `${i ? 'L' : 'M'}${x(pts[from + i].t).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const kOos = split ? Math.max(0, pts.findIndex(p => p.t >= tOos) - 1) : 0;
  const last = idx[idx.length - 1];
  const bPath = bIdx ? bIdx.map((v, i) => (v == null ? '' : `${bIdx.slice(0, i).some(u => u != null) ? 'L' : 'M'}${x(pts[i].t).toFixed(1)},${y(v).toFixed(1)}`)).join('') : '';
  const bLast = bVals.length ? bVals[bVals.length - 1] : null;
  const day = (t: number) => new Date(t).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', ...(t1 - t0 < 60 * DAY ? { hour: 'numeric', minute: '2-digit' } : {}) });
  const usd = (v: number) => `$${Math.round(v).toLocaleString()}`;

  const move = (e: React.PointerEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const t = t0 + Math.min(1, Math.max(0, (((e.clientX - r.left) / r.width) * W - L) / (W - L - R))) * (t1 - t0);
    let best = 0;
    for (let i = 1; i < pts.length; i++) if (Math.abs(pts[i].t - t) < Math.abs(pts[best].t - t)) best = i;
    setHover(best);
  };
  const h = hover == null ? null : { p: pts[hover], v: idx[hover], b: bIdx?.[hover] ?? null };
  const rows: [string, string, string][] = [
    ['Years', yrs.toFixed(1), active.years.toFixed(1)],
    ['Time active', '', fpct(active.active)],
    ['End index', fmtIdx(all.end), fmtIdx(active.end)],
    ['CAGR', fpct(all.cagr), fpct(active.cagr)],
    ['Sharpe', fnum(all.sharpe), fnum(active.sharpe)],
    ['Volatility', fpct(all.vol), fpct(active.vol)],
    ['Max drawdown', fpct(all.mdd), fpct(active.mdd)],
    ...(ins ? [['In-sample CAGR', fpct(ins.all.cagr), fpct(ins.active.cagr)], ['In-sample Sharpe', fnum(ins.all.sharpe), fnum(ins.active.sharpe)],
      ['In-sample max DD', fpct(ins.all.mdd), fpct(ins.active.mdd)]] as [string, string, string][] : []),
  ];

  return (
    <div className="eh-chart eh-report">
      <div className="eh-report-head">
        <b>{title} · {simulated ? 'Simulated' : 'Live'}</b>
        <span className="m-muted">{day(t0)} – {day(t1)} · {pts.length.toLocaleString()} points{split ? ` · out of sample from ${oosStart}` : ''}</span>
        <button type="button" className="eh-report-toggle" onClick={() => setShowStats(s => !s)}>{showStats ? 'Hide stats' : 'Show stats'}</button>
      </div>
      <div className="eh-report-plot">
        <svg ref={ref} viewBox={`0 0 ${W} ${H}`} onPointerMove={move} onPointerLeave={() => setHover(null)} role="img"
          aria-label={`${title}: growth of 100 from ${day(t0)} to ${day(t1)}, ending at ${fmtIdx(last)}`}>
          {ticks.map(v => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="grid" />
              <text x={L - 8} y={y(v) + 4} textAnchor="end" className="axis">{v.toLocaleString()}</text>
            </g>
          ))}
          {xt.map(tk => <line key={`g${tk.t}`} x1={x(tk.t)} x2={x(tk.t)} y1={T} y2={H - B} className="grid grid-v" />)}
          {xt.map(tk => <text key={tk.t} x={x(tk.t)} y={H - B + 18} textAnchor="middle" className="axis">{tk.label}</text>)}
          {xt.map(tk => <line key={`k${tk.t}`} x1={x(tk.t)} x2={x(tk.t)} y1={H - B} y2={H - B + 4} className="spine" />)}
          <text transform={`translate(14 ${(T + H - B) / 2}) rotate(-90)`} textAnchor="middle" className="axis">
            index (100 = start, {new Date(t0).toISOString().slice(0, 10)}){log ? ', log scale' : ''}
          </text>
          <line x1={L} x2={W - R} y1={y(100)} y2={y(100)} stroke="#b8bcc4" strokeDasharray="4 3" />
          <line x1={L} x2={L} y1={T} y2={H - B} className="spine" />
          <line x1={L} x2={W - R} y1={H - B} y2={H - B} className="spine" />
          {bPath && <path d={bPath} fill="none" stroke={BENCH_C} strokeWidth={1.8} strokeLinejoin="round" />}
          {split ? <>
            <line x1={x(tOos)} x2={x(tOos)} y1={T} y2={H - B} stroke="#6b7280" strokeDasharray="5 4" />
            <text x={x(tOos) + 5} y={H - B - 8} className="axis">out of sample →</text>
            <path d={path(0, kOos)} fill="none" stroke={IS_LINE} strokeWidth={2.2} strokeLinejoin="round" />
            <path d={path(kOos, idx.length - 1)} fill="none" stroke={OOS_C} strokeWidth={2.6} strokeLinejoin="round" />
          </> : <path d={path(0, idx.length - 1)} fill="none" stroke={OOS_C} strokeWidth={2.6} strokeLinejoin="round" />}
          <line x1={L} x2={W - R} y1={y(last)} y2={y(last)} stroke={OOS_C} strokeOpacity={0.7} strokeDasharray="5 4" />
          <rect x={W - R + 4} y={y(last) - 10} width={R - 8} height={20} rx={4} fill={OOS_C} />
          <text x={W - R + 4 + (R - 8) / 2} y={y(last) + 4.5} textAnchor="middle" className="eh-endlabel" fill="#fff">{fmtIdx(last)}</text>
          {h && <>
            <line x1={x(h.p.t)} x2={x(h.p.t)} y1={T} y2={H - B} stroke="#9ca3af" strokeDasharray="3 3" />
            <circle cx={x(h.p.t)} cy={y(h.v)} r={4} fill={OOS_C} stroke="#fff" strokeWidth={2} />
            {h.b != null && <circle cx={x(h.p.t)} cy={y(h.b)} r={4} fill={BENCH_C} stroke="#fff" strokeWidth={2} />}
          </>}
        </svg>
        {showStats && (
          <div className="eh-stats" aria-label="Performance statistics">
            <table>
              <thead><tr><th /><th>all days</th><th>active only</th></tr></thead>
              <tbody>{rows.map(([k, a, b]) => <tr key={k}><td>{k}</td><td>{a}</td><td>{b}</td></tr>)}</tbody>
            </table>
            <div className="eh-stats-foot">{usd(v0)} → {usd(pts[pts.length - 1].nav)}</div>
          </div>
        )}
        <div className="eh-report-legend">
          {split && <span><i style={{ background: IS_LINE }} />in sample (to {oosStart})</span>}
          <span><i style={{ background: OOS_C }} />{split ? 'out of sample' : title} <b>{fmtIdx(last)}</b>, CAGR {fpct(all.cagr)} (active only {fpct(active.cagr)}, {fpct(active.active)} of the time), max DD {fpct(all.mdd)}</span>
          {bench && bLast != null && bPerf && <span><i style={{ background: BENCH_C }} />{bench.symbol} (same dates) <b>{fmtIdx(bLast)}</b>, CAGR {fpct(bPerf.cagr)}, max DD {fpct(bPerf.mdd)}</span>}
        </div>
        {h && (
          <div className="eh-tip" style={{ left: `${Math.min(74, (x(h.p.t) / W) * 100)}%` }}>
            <div className="m-muted">{day(h.p.t)}</div>
            <div>index <b>{fmtIdx(h.v)}</b></div>
            <div>NAV <b>{money(h.p.nav)}</b></div>
            {bench && h.b != null && <div>{bench.symbol} <b>{fmtIdx(h.b)}</b> · same money <b>{money((h.b / 100) * v0)}</b></div>}
          </div>
        )}
      </div>
      {simulated && <div className="eh-report-note">Simulated, not actual trading results.</div>}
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
        : <p className="m-muted" style={{ fontSize: 12.5, margin: 0 }}>Backend silos (v2 and later) get a new engine from the frozen engine; a v1 silo&apos;s simulated and live engines are added to this list. Live is never started from here.</p>}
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

type Entry = {
  key: string; machine: string; stale: boolean; silo: string; states: Record<string, EngineState>; id: string;
  engine: string | null; v2: HangarEngine | null;
  curve: string;                 // the name its NAV rows are kept under: a v2 engine's own name, a silo engine's silo
};
type Curve = { equityCurve: Point[] };

const navOf = (c: Curve | null) => (c?.equityCurve ?? []).map(p => ({ t: new Date(p.cycle_time).getTime(), v: p.equity ?? p.balance }))
  .filter((p): p is { t: number; v: number } => Number.isFinite(p.t) && p.v != null && Number.isFinite(p.v));
const curveUrl = (e: Entry, kind: 'simulated' | 'live', points: number) =>
  `/api/silos/${encodeURIComponent(e.curve)}/data?engineKind=${kind}&only=equity&points=${points}&machine=${encodeURIComponent(e.machine)}`;
const pct = (v: number | null) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`);

/** Total return and the worst fall from a high, from a NAV series. */
/** Total return, max drawdown, the share of time in the market (points whose NAV moved) and the CAGR over that
 *  active time only. Flat (out-of-market) days do not move the NAV, so return and drawdown are the same either way. */
function stats(pts: { t?: number; v: number }[]) {
  if (pts.length < 2 || !(pts[0].v > 0)) return { ret: null, dd: null, active: null, cagrActive: null };
  let hi = pts[0].v, dd = 0, moved = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    hi = Math.max(hi, p.v); dd = Math.min(dd, p.v / hi - 1);
    if (i && Math.abs(p.v / pts[i - 1].v - 1) > 1e-9) moved++;
  }
  const ret = pts[pts.length - 1].v / pts[0].v - 1;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const active = moved / (pts.length - 1);
  const yrs = t0 != null && t1 != null ? ((t1 - t0) / (365.25 * DAY)) * active : 0;
  return { ret, dd, active, cagrActive: yrs > 0.05 ? (1 + ret) ** (1 / yrs) - 1 : null };
}

/** Running, stopped or failed, from what the machine last reported. */
function status(e: Entry): { label: string; tone: '' | 'good' | 'bad' } {
  if (e.v2) return e.v2.running.length ? { label: `running ${e.v2.running.join(', ')}`, tone: 'good' } : { label: e.v2.run && e.v2.run !== 'off' ? `set to ${e.v2.run}` : 'off', tone: '' };
  const on = Object.entries(e.states).filter(([, s]) => s?.pid).map(([k]) => (k === 'live' ? 'live' : 'simulated'));
  if (on.length) return { label: `running ${on.join(', ')}`, tone: 'good' };
  if (Object.values(e.states).some(s => s?.state === 'failed')) return { label: 'failed', tone: 'bad' };
  return { label: 'off', tone: '' };
}

// ── a small NAV line for a card: one series, the start level dashed ──
function Spark({ pts, label, oosStart }: { pts: { t: number; v: number }[]; label: string; oosStart?: string | null }) {
  if (pts.length < 2) return <div className="eh-spark-empty">No NAV yet: it fills in once the engine runs.</div>;
  const W = 260, H = 64, P = 3;
  let lo = Math.min(...pts.map(p => p.v)), hi = Math.max(...pts.map(p => p.v));
  // at least a ±0.05% window around the level: moves of a few dollars show, a fraction of a cent does not fill the box
  const mid = (hi + lo) / 2, half = Math.max((hi - lo) / 2, Math.abs(mid) * 0.0005, 1e-9);
  lo = mid - half; hi = mid + half;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t === t0 ? t0 + 1 : pts[pts.length - 1].t;
  const x = (t: number) => P + ((t - t0) / (t1 - t0)) * (W - 2 * P);
  const y = (v: number) => P + (1 - (v - lo) / (hi - lo)) * (H - 2 * P);
  const path = (ps: { t: number; v: number }[]) => ps.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const tOos = oosStart ? new Date(`${oosStart}T00:00:00Z`).getTime() : NaN;
  const cut = Number.isFinite(tOos) ? pts.findIndex(p => p.t >= tOos) : -1;
  const d = path(cut > 0 ? pts.slice(cut - 1) : pts);
  return (
    <svg className="eh-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
      {[0.25, 0.5, 0.75].map(g => <line key={g} x1={P} x2={W - P} y1={P + g * (H - 2 * P)} y2={P + g * (H - 2 * P)} stroke="#eef0f3" vectorEffect="non-scaling-stroke" />)}
      <line x1={P} x2={W - P} y1={y(pts[pts.length - 1].v)} y2={y(pts[pts.length - 1].v)} stroke={NAV_C} strokeOpacity={0.55} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
      {cut > 0 && <path d={path(pts.slice(0, cut))} fill="none" stroke={IS_C} strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
      <path d={d} fill="none" stroke={NAV_C} strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

// the label of a backend engine: its backend version as its machine reports it
const backendOf = (e: { v2: HangarEngine | null }) => (e.v2?.backend ? `backend ${e.v2.backend}` : 'backend');

// ── which broker account an engine trades: picked on its card from the person's Brokerage accounts ──
interface LinkOption { set_id: string; set_name: string; broker: string; environment: string; account_key: string; label: string; hint: string }
interface EngineLink { machine_name: string; engine: string; set_id: string; account_key: string }
interface Links { options: LinkOption[]; links: EngineLink[] }
type LinkCtl = { data: Links | null; link: (machine: string, engine: string, v: string) => Promise<void>; busy: string | null; error: string | null };

function BrokerPicker({ e, ctl }: { e: Entry; ctl: LinkCtl }) {
  const engine = e.engine ?? e.silo;
  const key = `${e.machine}/${engine}`;
  const cur = ctl.data?.links.find(l => l.machine_name === e.machine && l.engine === engine);
  const value = cur ? `${cur.set_id}|${cur.account_key}` : '';
  const opts = ctl.data?.options ?? [];
  const sets = [...new Map(opts.map(o => [o.set_id, o])).values()];
  const picked = cur ? opts.find(o => o.set_id === cur.set_id && o.account_key === cur.account_key) : null;
  return (
    <div className="eh-broker">
      <span className="eh-broker-label">Broker account</span>
      {!ctl.data ? <span className="m-muted">…</span> : !opts.length ? (
        <a className="eh-broker-add" href="/account/brokers">Add a broker account</a>
      ) : (
        <select className="eh-broker-select" value={value} disabled={ctl.busy === key} aria-label={`Broker account for ${engine}`}
          onChange={ev => void ctl.link(e.machine, engine, ev.target.value)}>
          <option value="">Not linked</option>
          {sets.map(st => (
            <optgroup key={st.set_id} label={`${st.set_name} · ${st.broker} ${st.environment}`}>
              {opts.filter(o => o.set_id === st.set_id).map(o => (
                <option key={o.account_key} value={`${o.set_id}|${o.account_key}`} disabled={o.environment !== 'practice'}>
                  {o.label} {o.hint}{o.environment !== 'practice' ? ' (live: engines trade practice only)' : ''}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      )}
      {picked && <span className={`eh-broker-env${picked.environment === 'live' ? ' live' : ''}`}>{picked.environment}</span>}
    </div>
  );
}

// ── one engine card: status, its NAV (live when it has traded live, else simulated), return, worst drop, Start/Stop ──
function EngineCard({ e, control, send, onOpen, links }: {
  e: Entry; control: boolean; onOpen: () => void; send: (m: string, a: string, x?: Record<string, unknown>) => void; links: LinkCtl;
}) {
  const { data: sim } = useJson<Curve>(curveUrl(e, 'simulated', 1500), 60000);
  const { data: live } = useJson<Curve>(curveUrl(e, 'live', 1500), 60000);
  const lp = navOf(live), sp = navOf(sim);
  // the card shows what its page opens on (simulated) until the live record is a month long; a short live record is a
  // line under it, so an hour of live trading is not drawn as if it were the engine's whole history
  const liveSpan = lp.length > 1 ? lp[lp.length - 1].t - lp[0].t : 0;
  const showLive = lp.length > 1 && (liveSpan >= 30 * DAY || sp.length < 2);
  const liveNote = lp.length > 1 && !showLive ? lp : null;
  const pts = showLive ? lp : sp;
  const { ret, dd, active, cagrActive } = stats(pts);
  const st = status(e);
  const simRunning = !!e.states.sim?.pid;
  const last = pts.length ? pts[pts.length - 1] : null;
  const span = pts.length > 1 ? pts[pts.length - 1].t - pts[0].t : null;      // how long the record shown covers
  return (
    <article className="eh-card" aria-label={e.engine ?? e.silo}>
      <button type="button" className="eh-card-open" onClick={onOpen} aria-label={`Open ${e.engine ?? e.silo}`}>
        <div className="eh-card-head">
          <b>{e.engine ?? e.silo}</b>
          <span className={`m-badge ${st.tone}`}>{st.label}</span>
        </div>
        <div className="eh-card-sub"><span className="eh-chip">{e.v2 ? backendOf(e) : 'silo'}</span>{e.v2 ? '' : <span className="m-muted">{e.silo}</span>}{e.stale && <span className="m-muted">machine not reporting</span>}<span className="m-muted eh-card-kind">{showLive ? 'live' : 'simulated'}</span></div>
        <Spark pts={pts} oosStart={showLive ? null : e.v2?.oos_start} label={`${showLive ? 'Live' : 'Simulated'} NAV, ${pct(ret)} total, worst drop ${pct(dd)}`} />
        <div className="eh-card-stats">
          <span><small>{showLive ? 'Live' : 'Simulated'} return</small><b className="m-num">{pct(ret)}</b></span>
          <span title="Annual return over the days it was in the market"><small>CAGR, active only</small><b className="m-num">{pct(cagrActive)}</b></span>
          <span title="Worst fall from a peak (the same on active days only: flat days do not move the NAV)"><small>Max drawdown</small><b className="m-num">{pct(dd)}</b></span>
          <span title="Share of the record's steps in which the NAV moved (it moves while positions are open)"><small>Time active</small><b className="m-num">{active == null ? '—' : `${Math.round(active * 100)}%`}</b>{showLive && span != null && span < DAY && <small>of {span < 3_600_000 ? `${Math.max(1, Math.round(span / 60_000))}m` : `${(span / 3_600_000).toFixed(1)}h`} live</small>}</span>
        </div>
        <div className="m-muted eh-card-foot">{last ? `NAV ${last.v.toLocaleString(undefined, { maximumFractionDigits: 0 })} · last point ${ago(last.t)}` : 'no NAV yet'}</div>
        {liveNote && (
          <div className="m-muted eh-card-foot" title="The live (practice) record so far; the card switches to it once it is a month long">
            Live since {new Date(liveNote[0].t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}: <b className="m-num">{pct(liveNote[liveNote.length - 1].v / liveNote[0].v - 1)}</b> · NAV {liveNote[liveNote.length - 1].v.toLocaleString(undefined, { maximumFractionDigits: 0 })} · {ago(liveNote[liveNote.length - 1].t)}
          </div>
        )}
      </button>
      {control && <BrokerPicker e={e} ctl={links} />}
      {control && (
        <div className="eh-card-actions">
          {e.v2 ? (
            <span className="m-muted" style={{ fontSize: 12 }} title="Started and stopped on its machine by the hangar worker">Run set on the machine ({e.v2.run ?? 'off'})</span>
          ) : simRunning ? (
            <button className="m-btn" onClick={() => send(e.machine, 'engine_stop', { silo: e.silo, kind: 'sim' })}>Stop simulated</button>
          ) : (
            <button className="m-btn primary" disabled={e.stale} title={e.stale ? 'The machine is not reporting' : undefined}
              onClick={() => send(e.machine, 'engine_start', { silo: e.silo, kind: 'sim', sim_balance: 10000 })}>Start simulated</button>
          )}
          <button className="m-btn" style={{ marginLeft: 'auto' }} onClick={onOpen}>Open</button>
        </div>
      )}
    </article>
  );
}

export default function EnginesModule() {
  const { data: machines, control, demo, error, reload } = useMachines();
  const { msg, send } = useControl(reload);
  const engines = useMemo<Entry[]>(() => (machines ?? []).filter(m => m.live_status).flatMap(m => {
    const s = m.live_status!;
    const silos = [...new Set([...(s.silos ?? []), ...Object.keys(s.engines ?? {})])].sort();
    const v2silos = new Set(Object.values(s.hangar ?? {}).map(h => h.silo ?? '').flatMap(x => [x, x.replace(/^own:/, '')]).filter(Boolean));
    const v1 = silos.filter(silo => !v2silos.has(silo)).map(silo => ({ key: `${m.machine_name}/${silo}`, machine: m.machine_name, stale: isStale(m), silo,
      states: s.engines?.[silo] ?? {}, id: silo, engine: null, v2: null, curve: silo }));
    const v2 = Object.entries(s.hangar ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([name, h]) => ({
      key: `${m.machine_name}/engine:${name}`, machine: m.machine_name, stale: isStale(m), silo: h.silo ?? '',
      states: {} as Record<string, EngineState>, id: `engine:${name}`, engine: name, v2: h, curve: name }));
    return [...v2, ...v1];
  }), [machines]);
  const { data: siloRows } = useJson<SiloRegistryRow[]>(control ? '/api/silos' : null, 60000);
  const controllers = useMemo(() => (machines ?? []).map(m => m.machine_name), [machines]);
  const [creating, setCreating] = useState<string | null>(null);       // the machine a New engine form is open for
  const [linkData, setLinkData] = useState<Links | null>(null);
  const [linkBusy, setLinkBusy] = useState<string | null>(null);
  const [linkErr, setLinkErr] = useState<string | null>(null);
  useEffect(() => {
    if (!control) return;
    api<Links>('/api/me/engine-broker-links').then(setLinkData).catch(() => setLinkData({ options: [], links: [] }));
  }, [control]);
  const links: LinkCtl = {
    data: linkData, busy: linkBusy, error: linkErr,
    link: async (machine, engine, v) => {
      const [set_id, account_key] = v ? v.split('|') : ['', ''];
      setLinkBusy(`${machine}/${engine}`); setLinkErr(null);
      try { setLinkData(await api<Links>('/api/me/engine-broker-links', { method: 'PUT', body: JSON.stringify({ machine_name: machine, engine, set_id, account_key }) })); }
      catch (err) { setLinkErr(`${engine}: ${(err as Error).message}`); }
      finally { setLinkBusy(null); }
    },
  };
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const open = engines.find(e => e.key === openKey) ?? null;

  // the browser's Back button closes an open engine
  useEffect(() => {
    const onPop = () => setOpenKey(new URLSearchParams(window.location.search).get('engine'));
    onPop();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const go = (key: string | null) => {
    const u = new URL(window.location.href);
    if (key) u.searchParams.set('engine', key); else u.searchParams.delete('engine');
    window.history.pushState(null, '', u);
    setOpenKey(key);
  };

  const siloNames = (machine: string) => [...new Set((siloRows ?? []).filter(r => r.machine_name === machine).map(r => r.silo_name))].sort();
  const intro = demo ? "The demo's engines run on a simulated machine: open one to build its portfolio and models."
    : 'Every engine on your controllers. Open one for its charts, run controls and setup. Live trades the OANDA practice account only.';

  if (open) return (
    <Page title="Engine Hangar" intro={intro}>
      <Notice msg={msg} />
      {linkErr && <p className="m-error">{linkErr}</p>}
      <EngineDetail e={open} control={control} send={send} onBack={() => go(null)} links={links} />
    </Page>
  );

  return (
    <Page title="Engine Hangar" intro={intro}>
      <Notice msg={msg} />
      <Notice msg={note} />
      {linkErr && <p className="m-error">{linkErr}</p>}
      {error && <p className="m-error">{error}</p>}
      {!machines && !error && <p className="m-muted">Loading your controllers…</p>}
      {machines && !controllers.length && <div className="m-card m-empty">No Arcium controller has been shared with this account yet.</div>}
      {controllers.map(machine => {
        const here = engines.filter(e => e.machine === machine);
        const m = machines?.find(x => x.machine_name === machine);
        return (
          <section key={machine} className="eh-group" aria-label={machine}>
            <header className="eh-group-head">
              <span className={`eh-dot ${m && !isStale(m) ? 'on' : ''}`} aria-hidden />
              <h2>{machine}</h2>
              <span className="m-muted">{here.length} engine{here.length === 1 ? '' : 's'} · {m?.live_status_at ? `reported ${ago(m.live_status_at)}` : 'not reporting'}</span>
            </header>
            {creating === machine && (
              <NewEngine machine={machine} silos={siloNames(machine)} taken={here.map(e => e.engine ?? '').filter(Boolean)}
                onDone={text => { setCreating(null); setNote({ ok: true, text }); reload(); }} onError={text => setNote({ ok: false, text })} />
            )}
            <div className="eh-grid">
              {here.map(e => <EngineCard key={e.key} e={e} control={control} send={send} onOpen={() => go(e.key)} links={links} />)}
              {control && (
                <button type="button" className="eh-card eh-card-new" aria-expanded={creating === machine}
                  onClick={() => setCreating(c => (c === machine ? null : machine))}>
                  <span className="eh-card-new-plus" aria-hidden>{creating === machine ? '×' : '+'}</span>
                  <b>{creating === machine ? 'Close the form' : 'New engine'}</b>
                  <span className="m-muted">on {machine}</span>
                </button>
              )}
            </div>
            {!here.length && <p className="m-muted" style={{ margin: 0 }}>{m?.live_status ? 'No engines on this machine yet.' : 'This machine has not reported its engines yet.'}</p>}
          </section>
        );
      })}
    </Page>
  );
}

// ── an engine that runs its own components: its portfolios as the machine reports them (read only) ──
function EngineComponents({ e }: { e: Entry }) {
  const c = e.v2?.components;
  const ports = c?.portfolios ?? [];
  return (
    <section className="eh-box" aria-label="Engine portfolios">
      <div className="eh-bar" style={{ marginBottom: 8 }}>
        <h2 className="eh-title" style={{ margin: 0 }}>Engine portfolios</h2>
        <span className="m-muted" style={{ fontSize: 12.5 }}>
          {ports.length ? `${ports.length} portfolio${ports.length === 1 ? '' : 's'} · ${ports.reduce((n, p) => n + (p.instruments?.length ?? 0), 0)} starting picks · data rate ${c?.data_rate ?? '–'} · from ${e.machine}, read only. The rotator replaces the picks on its first cycle, then monthly.` : `waiting for ${e.machine} to report this engine's components`}
        </span>
      </div>
      {ports.length > 0 && (
        <table className="eh-comp">
          <thead><tr><th>Portfolio</th><th>Group</th><th>Model</th><th>Rate</th><th>Starting picks</th></tr></thead>
          <tbody>{ports.map(p => (
            <tr key={p.name}>
              <td><b>{p.name}</b></td>
              <td>{p.group ?? '–'}</td>
              <td>{p.alpha_model ?? '–'}</td>
              <td>{p.timeframe ?? c?.data_rate ?? '–'}</td>
              <td><div className="eh-chips">{(p.instruments ?? []).map(i => <span key={i} className="eh-sym">{i}</span>)}{!p.instruments?.length && <span className="m-muted">none picked yet</span>}</div></td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </section>
  );
}

// ── a backend engine's run (admins): Off / Simulated / Live, requested here and applied by its machine at its next report ──
type RunReq = { machine_name: string; engine: string; run: string; requested_at: string };
const RUN_LABEL: Record<string, string> = { off: 'Stopped', simulated: 'Simulating', live: 'Live (practice)' };
/** One button: Start (live on the OANDA practice account) while it is not live, Stop while it is; asks in the page,
 *  not a pop-up (a browser can silently block pop-ups, and then the button seemed to do nothing). */
function RunPicker({ e }: { e: Entry }) {
  const { data, reload } = useJson<{ requests: RunReq[] }>('/api/engines/run', 30000);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ask, setAsk] = useState<'live' | 'off' | null>(null);
  const name = e.engine ?? e.silo;
  const keeps = e.v2?.run ?? 'off';
  const req = data?.requests?.find(r => r.machine_name === e.machine && r.engine === name) ?? null;
  const pending = req && req.run !== keeps ? req : null;
  const target = pending?.run ?? keeps;                     // what it is, or is about to be, doing
  const kind = keeps === 'live' ? 'live' : keeps === 'simulated' ? 'simulated' : null;
  const st = kind ? e.v2?.states?.[kind] : null;
  async function send(run: string) {
    setAsk(null);
    if (run === target) return;
    setBusy(true); setErr('');
    try { await api('/api/engines/run', { method: 'PUT', body: JSON.stringify({ machine_name: e.machine, engine: name, run }) }); reload(); }
    catch (x) { setErr(String((x as Error).message || x)); }
    finally { setBusy(false); }
  }
  const off = busy || e.stale;
  return (
    <>
      {target === 'live'
        ? <button type="button" className="m-btn danger" disabled={off} onClick={() => setAsk('off')}>Stop</button>
        : <button type="button" className="m-btn primary" disabled={off} onClick={() => setAsk('live')}>Start</button>}
      <span className="m-muted" style={{ fontSize: 12.5 }}>
        {backendOf(e)} · {RUN_LABEL[keeps] ?? keeps}
        {st?.state ? ` · ${st.state}${st.cycle ? `, cycle ${st.cycle}` : ''}${st.updated ? `, ${ago(st.updated * 1000)}` : ''}` : ''}
        {pending ? ` · ${pending.run === 'live' ? 'start' : pending.run === 'off' ? 'stop' : 'simulate'} requested ${ago(pending.requested_at)}: the machine applies it within a minute` : ''}
      </span>
      {ask && (
        <span className="eh-confirm" role="alertdialog" aria-label={ask === 'live' ? 'Start live' : 'Stop'} style={{ flexBasis: '100%', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
          {ask === 'live'
            ? `Start ${name} live on the OANDA practice account linked on its card? Its simulated run stops; its live NAV and the QQQ line start from the first cycle.`
            : `Stop ${name}? It cancels its orders and closes its positions.`}
          <button type="button" className={`m-btn ${ask === 'live' ? 'primary' : 'danger'}`} onClick={() => send(ask)}>{ask === 'live' ? 'Yes, start' : 'Yes, stop'}</button>
          <button type="button" className="m-btn" onClick={() => setAsk(null)}>Cancel</button>
        </span>
      )}
      {st?.error && <span className="m-error" style={{ fontSize: 12, flexBasis: '100%' }}>{st.error}</span>}
      {err && <span className="m-error" style={{ fontSize: 12, flexBasis: '100%' }}>{err}</span>}
    </>
  );
}

// ── one engine, opened from its card ──
function EngineDetail({ e, control, send, onBack, links }: {
  e: Entry; control: boolean; onBack: () => void; send: (m: string, a: string, x?: Record<string, unknown>) => void; links: LinkCtl;
}) {
  const [kind, setKind] = useState<Kind>('sim');
  const { data: nav } = useJson<Curve>(curveUrl(e, kind === 'live' ? 'live' : 'simulated', 6000), 30000);
  const qqq = useBench('QQQ');
  const st = status(e);
  return (
    <div className="eh">
      <div className="eh-bar eh-bar-top">
        <button className="m-btn" onClick={onBack}>← All engines</button>
        <b style={{ fontSize: 16 }}>{e.engine ?? e.silo}</b>
        <span className="m-muted">{e.machine}{e.v2 ? '' : ` · silo ${e.silo}`}</span>
        <span className={`m-badge ${st.tone}`}>{st.label}</span>
        {control && <span style={{ marginLeft: 'auto' }}><BrokerPicker e={e} ctl={links} /></span>}
      </div>
      <div className="eh-bar">
        <span className="eh-mode-cap">View</span>
        <div className="eh-mode" role="group" aria-label="Engine mode">
          {(['sim', 'live'] as const).map(k => (
            <button key={k} type="button" aria-pressed={kind === k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{k === 'live' ? 'Live' : 'Simulated'}</button>
          ))}
        </div>
        {e.v2 ? (
          control ? <RunPicker e={e} /> : <span className="m-muted" style={{ fontSize: 12.5 }}>{backendOf(e)} · runs {e.v2.run ?? 'off'}</span>
        ) : (
          <RunControls key={`${e.silo}/${kind}`} machine={e.machine} silo={e.silo} kind={kind} state={e.states[kind]}
            stale={e.stale} control={control} send={send} />
        )}
      </div>

      <section className="eh-box" aria-label="NAV">
        <NavChart points={nav?.equityCurve ?? []} oosStart={kind === 'sim' ? e.v2?.oos_start : null} title={e.engine ?? e.silo} simulated={kind === 'sim'} bench={qqq} />
      </section>

      {e.v2 && control && kind === 'live' && <EnginePositions machine={e.machine} engine={e.engine ?? e.silo} />}
      {e.v2 && <EngineComponents e={e} />}
      {e.v2 && (
        <p className="m-muted" style={{ margin: 0, fontSize: 12.5 }}>
          This engine runs its own components ({backendOf(e)}): the setup below is saved on this site (Save setup…). The engine on {e.machine} keeps running its own components until that setup is applied on the machine.
        </p>
      )}
      <SiloSetup e={e.v2 ? { ...e, silo: e.engine ?? e.silo } : e} kind={kind} control={control} fixedRate={e.v2 ? e.v2.components?.data_rate ?? null : null} />
    </div>
  );
}

// ── a silo engine's setup: Save / Load a named setup, the engine portfolio, the watchlist and model tracker ──
function SiloSetup({ e, kind, control, fixedRate }: { e: Entry; kind: Kind; control: boolean; fixedRate?: string | null }) {
  const silo = e.silo;
  const [cfg, setCfg] = useState<EngineConfig | null>(null);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [load, setLoad] = useState<EngineConfig | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [saveAs, setSaveAs] = useState<string | null>(null);         // the inline Save form's name; null: closed
  const loadSaved = useCallback(() => { api<{ engines: Saved[] }>('/api/engines/hangar').then(d => setSaved(d.engines ?? [])).catch(() => {}); }, []);
  useEffect(() => { loadSaved(); }, [loadSaved]);
  async function save(ev: React.FormEvent) {
    ev.preventDefault();
    const name = saveAs?.trim();
    if (!cfg || !name) return;
    try {
      const d = await api<{ engines: Saved[] }>('/api/engines/hangar', { method: 'POST', body: JSON.stringify({ name, config: cfg }) });
      setSaved(d.engines ?? []);
      setSaveAs(null);
      setNote({ ok: true, text: `Saved "${name}": ${cfg.instruments.length} instruments, ${Object.keys(cfg.models).length} model assignments.` });
    } catch (err) { setNote({ ok: false, text: (err as Error).message }); }
  }
  function loadNamed(name: string) {
    const s = saved.find(x => x.name === name);
    if (!s) return;
    if (cfg?.instruments.length && !window.confirm(`Load "${name}" onto ${silo} (${kind === 'live' ? 'live' : 'simulated'})? It replaces the instruments and models shown.`)) return;
    setLoad({ ...s.config, portfolio_name: s.config.portfolio_name ?? name });
  }

  // the controller machine is sent what changed (the owner's live site only; the demo's machine is simulated)
  const dispatch = useCallback(async (command: string, flags: Record<string, unknown>) => {
    if (!control || e.v2) return;                       // v2 engines: no command path to their machine yet
    await api('/api/scripts/dispatch', { method: 'POST', body: JSON.stringify({ machine_name: e.machine, command, flags }) }).catch(() => {});
  }, [control, e.machine, e.v2]);
  const synced = useCallback((prev: EngineConfig | null, next: EngineConfig) => {
    const sameList = prev && prev.instruments.length === next.instruments.length && prev.instruments.every((s, i) => s === next.instruments[i]);
    if (!sameList && next.instruments.length) void dispatch('apply_watchlist', { watchlist_name: next.portfolio_name ?? `${silo} ${next.engine_kind}`,
      silo_name: silo, engine_kind: next.engine_kind, instruments: next.instruments.join(',') });
    const before = prev?.models ?? {};
    for (const [k, m] of Object.entries(next.models)) {
      if (before[k]?.model_hash === m.model_hash) continue;
      void dispatch('add_model_to_silo', { model_hash: m.model_hash, catalog_source: m.catalog_source ?? '', signal_name: m.signal_name ?? '',
        model_name: (m.model_name as string) ?? m.signal_name ?? '', model_type: (m.model_type as string) ?? m.type ?? '', silo_name: silo, silo_key: silo,
        engine_kind: next.engine_kind, instrument_name: k === '*' ? '' : k, instruments: k === '*' ? next.instruments.join(',') : '', data_rate: m.data_rate ?? '' });
    }
    for (const [k, m] of Object.entries(before)) {
      if (next.models[k]) continue;                           // kept or replaced: nothing to remove
      void dispatch('remove_model_from_silo', { model_hash: m.model_hash, signal_name: m.signal_name ?? '', model_name: (m.model_name as string) ?? m.signal_name ?? '',
        silo_name: silo, silo_key: silo, engine_kind: next.engine_kind, instrument_name: k === '*' ? '' : k, data_rate: m.data_rate ?? '' });
    }
  }, [dispatch, silo]);

  // the bottom tabs: the portfolio watchlist (drag a list or symbols up) and the model tracker (drag models up)
  const [tab, setTab] = useState<'portfolios' | 'models'>('portfolios');
  const [incoming, setIncoming] = useState<{ name: string; symbols: string[]; at: number } | null>(null);
  const [favorites, setFavorites] = useState<Record<string, Row[]>>({});
  const [favList, setFavList] = useState('favorites');
  useEffect(() => { api<{ favorites: Record<string, Row[]> }>('/api/models/favorites').then(d => setFavorites(d.favorites ?? {})).catch(() => {}); }, []);
  const favPost = async (row: Row, list: string, action: 'add' | 'remove') => {
    try { const d = await api<{ favorites: Record<string, Row[]> }>('/api/models/favorites', { method: 'POST', body: JSON.stringify({ list, row: normalizeModel(row), action }) }); setFavorites(d.favorites ?? {}); }
    catch (err) { setNote({ ok: false, text: (err as Error).message }); }
  };
  const favPut = async (next: Record<string, Row[]>) => {
    try { const d = await api<{ favorites: Record<string, Row[]> }>('/api/models/favorites', { method: 'PUT', body: JSON.stringify({ favorites: next }) }); setFavorites(d.favorites ?? {}); }
    catch (err) { setNote({ ok: false, text: (err as Error).message }); }
  };
  const beginDrag = (ev: React.DragEvent, row: Row) => {
    const payload = JSON.stringify(normalizeModel(row));
    ev.dataTransfer.setData('application/x-arcium-model', payload);
    ev.dataTransfer.setData('application/json', payload);
    ev.dataTransfer.effectAllowed = 'copy';
  };
  const parseDrop = (ev: React.DragEvent) => {
    const raw = ev.dataTransfer.getData('application/x-arcium-model') || ev.dataTransfer.getData('application/json');
    try { return raw ? normalizeModel(JSON.parse(raw)) : null; } catch { return null; }
  };

  const forKind = saved.filter(s => (s.engine_kind === 'live' ? 'live' : 'sim') === kind);
  const replacing = saveAs != null && saved.some(s => s.name === saveAs.trim());
  return (
    <>
      <Notice msg={note} />
      <div className="eh-bar">
        {saveAs == null ? (
          <button className="m-btn" disabled={!cfg} onClick={() => setSaveAs(cfg?.portfolio_name ? `${cfg.portfolio_name} ${kind}` : `${silo} ${kind}`)}>Save setup…</button>
        ) : (
          <form className="eh-bar" onSubmit={save} aria-label="Save this engine setup">
            <input className="m-input" autoFocus value={saveAs} onChange={ev => setSaveAs(ev.target.value)} aria-label="Setup name" style={{ width: 220 }} />
            <button className="m-btn primary" type="submit" disabled={!saveAs.trim()}>{replacing ? 'Replace' : 'Save'}</button>
            <button className="m-btn" type="button" onClick={() => setSaveAs(null)}>Cancel</button>
            {replacing && <span className="m-muted" style={{ fontSize: 12.5 }}>replaces the saved setup with this name</span>}
          </form>
        )}
        <select className="m-input" aria-label="Load a saved engine setup" value="" onChange={ev => loadNamed(ev.target.value)} disabled={!saved.length}>
          <option value="">{saved.length ? 'Load a saved setup…' : 'No saved setups yet'}</option>
          {forKind.length > 0 && <optgroup label={kind === 'live' ? 'Live setups' : 'Simulated setups'}>
            {forKind.map(s => <option key={s.name} value={s.name}>{s.name} · {s.config.instruments?.length ?? 0} instruments</option>)}
          </optgroup>}
          {saved.length > forKind.length && <optgroup label={kind === 'live' ? 'Simulated setups' : 'Live setups'}>
            {saved.filter(s => !forKind.includes(s)).map(s => <option key={s.name} value={s.name}>{s.name} · {s.config.instruments?.length ?? 0} instruments</option>)}
          </optgroup>}
        </select>
      </div>

      <EnginePortfolio key={`${silo}-${kind}`} siloKey={silo} kind={kind} seed={EMPTY_SEED}
        load={load} onLoaded={() => setLoad(null)} incoming={incoming} onSynced={synced} onChange={setCfg} fixedRate={fixedRate} />

      <details className="eh-box eh-drawer">
        <summary>Watchlists and models <span className="m-muted" style={{ fontWeight: 400, fontSize: 12.5 }}>build a watchlist, or drag symbols and models into the portfolio</span></summary>
        <div className="eh-tabs" role="tablist" aria-label="Portfolio watchlist and model tracker">
          {([['portfolios', 'Portfolio watchlist'], ['models', 'Model tracker']] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
        <div className="eh-managers">
          {tab === 'portfolios' ? (
            <WatchlistPanel key={silo} initialList={cfg?.portfolio_name ?? null} allowHub={control} wide engineRate={cfg?.settings?.data_rate ?? 'D'}
              appliedName={cfg?.portfolio_name ?? null} onApply={(name, symbols) => setIncoming({ name, symbols, at: Date.now() })} />
          ) : (
            <ModelFavoritesPanel siloName={silo} siloKey={silo} engineKind={kind} favorites={favorites}
              activeList={favList} setActiveList={setFavList}
              onToggle={(row, list, add) => favPost(row, list, add ? 'add' : 'remove')}
              onCreate={name => favPut({ ...favorites, [name]: favorites[name] ?? [] })}
              onRemove={(row, list) => favPost(row, list, 'remove')}
              onDropRow={(row, list) => favPost(row, list, 'add')}
              onReplaceAll={favPut} beginDrag={beginDrag} parseDrop={parseDrop} />
          )}
        </div>
      </details>
    </>
  );
}
