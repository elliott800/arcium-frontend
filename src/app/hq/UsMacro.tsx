'use client';

// /hq "US Macro": the domestic macro dashboard as an app window. Readings (every US indicator, its latest value, the
// change and a sparkline), the factor table (each factor bullish / neutral / bearish against its levels, with the
// overall score) and the dashboard charts. Data from /api/macro/us (the Data Hub API's macro analytics); refreshed
// every five minutes while open.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import m from './macro.module.css';

type Pt = [number, number];
interface Reading {
  id: string; name: string; group: string; units: string; decimals: number; better: 'up' | 'down' | null;
  status: 'ok' | 'missing' | 'no_source'; latest?: { t: number; v: number }; previous?: { t: number; v: number } | null;
  spark?: number[];
}
interface Line { name: string; expr?: string; units?: string; points?: Pt[]; last?: { t: number; v: number } | null; missing?: string[] }
interface FactorRow {
  id: string; factor: string; bias?: string; kind?: string; status?: string; needs?: string | null; lines?: Line[];
  bullish?: string; neutral?: string; bearish?: string;
  stats?: { average?: number; pct_at_or_below?: number; yoy_change?: number };
}
interface Chart { id: string; name: string; lines?: Line[]; needs?: string | null; index?: number }
interface MacroData {
  asof: string | null; years: number | 'max'; error?: string;
  readings: { readings?: Reading[] } | null;
  factors: { rows?: FactorRow[]; score?: { bullish: number; neutral: number; bearish: number; read: number; score: number } } | null;
  dashboard: { sections?: { title: string; charts: Chart[] }[] } | null;
}

const TABS = ['Charts', 'Factors', 'Readings'] as const;
const LOOKBACKS = [['1', '1y'], ['5', '5y'], ['10', '10y'], ['20', '20y'], ['max', 'Max']] as const;
const COLORS = ['#0b8fd0', '#e67e22', '#27ae60', '#8e44ad'];
const REFRESH_MS = 5 * 60_000;

const fmt = (v: number | undefined | null, d = 2) =>
  v === undefined || v === null || !Number.isFinite(v) ? '–' : v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
// a line the catalog names by its expression (fred:DGS2, price:TLT / price:DBC): its series ids
const label = (name: string) => (/^[a-z]+:/.test(name) ? name.replace(/\b[a-z]+:/g, '').replace(/@yoy/g, ' y/y').replace(/@\w+/g, '') : name);
const withUnits = (v: number, u?: string) =>
  (u === '$' ? `$${fmt(v)}` : `${fmt(v)}${!u ? '' : /^[a-z]/i.test(u) ? ` ${u}` : u}`);
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${28 - ((v - lo) / span) * 26 - 1}`).join(' ');
  return <svg className={m.spark} viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden><polyline points={pts} /></svg>;
}

type Scale = { lo: number; hi: number };
function scaleOf(pts: Pt[]): Scale {
  let lo = Math.min(...pts.map(p => p[1])), hi = Math.max(...pts.map(p => p[1]));
  if (lo === hi) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.06;
  return { lo: lo - pad, hi: hi + pad };
}
// two lines whose ranges barely overlap (SPY and VIX) get an axis each: the second line on the right
function dualAxis(a: Scale, b: Scale): boolean {
  const inter = Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo);
  return inter / Math.min(a.hi - a.lo, b.hi - b.lo) < 0.3;
}

function LineChart({ lines }: { lines: Line[] }) {
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);    // a time
  const drawn = useMemo(() => lines.filter(l => (l.points?.length ?? 0) > 1), [lines]);
  const box = useMemo(() => {
    const all = drawn.flatMap(l => l.points!);
    if (!all.length) return null;
    const t0 = Math.min(...all.map(p => p[0])), t1 = Math.max(...all.map(p => p[0]));
    const scales = drawn.map(l => scaleOf(l.points!));
    const dual = drawn.length === 2 && dualAxis(scales[0], scales[1]);
    const left = dual ? scales[0] : scaleOf(all);
    return { t0, t1: t1 === t0 ? t0 + 1 : t1, left, right: dual ? scales[1] : null };
  }, [drawn]);
  if (!box) return <p className={m.muted}>No data in this window.</p>;
  const W = 600, H = 200, L = 58, R = box.right ? 58 : 8, T = 10, B = 24;
  const x = (t: number) => L + ((t - box.t0) / (box.t1 - box.t0)) * (W - L - R);
  const yOf = (sc: Scale) => (v: number) => T + (1 - (v - sc.lo) / (sc.hi - sc.lo)) * (H - T - B);
  const yLeft = yOf(box.left);
  const yFor = (i: number) => (box.right && i === 1 ? yOf(box.right) : yLeft);
  const tickVals = (sc: Scale) => [sc.lo, (sc.lo + sc.hi) / 2, sc.hi];
  const dec = (sc: Scale) => (Math.abs(sc.hi - sc.lo) < 10 ? 2 : 0);
  const near = (pts: Pt[], t: number) => pts.reduce((a, p) => (Math.abs(p[0] - t) < Math.abs(a[0] - t) ? p : a), pts[0]);
  const move = (e: React.MouseEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(box.t0 + Math.min(1, Math.max(0, (px - L) / (W - L - R))) * (box.t1 - box.t0));
  };
  return (
    <div className={m.chartWrap}>
      <svg ref={ref} className={m.chart} viewBox={`0 0 ${W} ${H}`} onMouseMove={move} onMouseLeave={() => setHover(null)}
        role="img" aria-label={drawn.map(l => l.name).join(', ')}>
        {tickVals(box.left).map((v, i) => (
          <g key={i}><line x1={L} x2={W - R} y1={yLeft(v)} y2={yLeft(v)} className={m.grid} />
            <text x={L - 6} y={yLeft(v) + 5} textAnchor="end" className={m.axis}
              style={box.right ? { fill: COLORS[0] } : undefined}>{fmt(v, dec(box.left))}</text></g>
        ))}
        {box.right && tickVals(box.right).map((v, i) => (
          <text key={`r${i}`} x={W - R + 6} y={yOf(box.right!)(v) + 5} className={m.axis} style={{ fill: COLORS[1] }}>
            {fmt(v, dec(box.right!))}</text>
        ))}
        {box.left.lo < 0 && box.left.hi > 0 && <line x1={L} x2={W - R} y1={yLeft(0)} y2={yLeft(0)} className={m.zero} />}
        <text x={L} y={H - 4} className={m.axis}>{new Date(box.t0).getFullYear()}</text>
        <text x={W - R} y={H - 4} textAnchor="end" className={m.axis}>{new Date(box.t1).getFullYear()}</text>
        {drawn.map((l, i) => {
          const y = yFor(i);
          return <polyline key={l.name} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth={1.5}
            points={l.points!.map(p => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ')} />;
        })}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} className={m.cursor} />}
      </svg>
      <div className={m.legend}>
        {drawn.map((l, i) => {
          const p = hover !== null ? near(l.points!, hover) : l.points![l.points!.length - 1];
          return (
            <span key={l.name}><i style={{ background: COLORS[i % COLORS.length] }} />
              {drawn.length > 1 && l.expr ? label(l.expr) : label(l.name)}
              {box.right && <small>({i === 0 ? 'left' : 'right'})</small>}
              <b>{withUnits(p[1], l.units)}</b>
              <small>{day(p[0])}</small></span>
          );
        })}
      </div>
    </div>
  );
}

function Readings({ list }: { list: Reading[] }) {
  const groups = [...new Set(list.map(r => r.group))];
  return (
    <>{groups.map(g => (
      <section key={g}>
        <h3 className={m.h3}>{g}</h3>
        <div className={m.cards}>
          {list.filter(r => r.group === g).map(r => {
            const d = r.latest && r.previous ? r.latest.v - r.previous.v : null;
            const good = d === null || d === 0 || !r.better ? null : (d > 0) === (r.better === 'up');
            return (
              <div key={r.id} className={m.card}>
                <div className={m.cardName}>{r.name}</div>
                {r.status !== 'ok' ? <div className={m.muted}>Not recorded yet</div> : (<>
                  <div className={m.value}>{fmt(r.latest!.v, r.decimals)}<small>{r.units}</small></div>
                  <div className={`${m.change} ${good === true ? m.good : good === false ? m.bad : ''}`}>
                    {d === null ? '' : `${d > 0 ? '▲' : d < 0 ? '▼' : '■'} ${fmt(Math.abs(d), r.decimals)}`}
                    <small>{day(r.latest!.t)}</small></div>
                  <Spark values={r.spark ?? []} />
                </>)}
              </div>
            );
          })}
        </div>
      </section>
    ))}</>
  );
}

function Factors({ data }: { data: NonNullable<MacroData['factors']> }) {
  const [open, setOpen] = useState<string | null>(null);
  const rows = (data.rows ?? []).filter(r => r.kind !== 'heading');
  const sc = data.score;
  return (
    <>
      {sc && (
        <div className={m.score}>
          <span>Overall</span><strong className={sc.score > 0.1 ? m.good : sc.score < -0.1 ? m.bad : ''}>{fmt(sc.score)}</strong>
          <span className={m.good}>{sc.bullish} bullish</span><span>{sc.neutral} neutral</span>
          <span className={m.bad}>{sc.bearish} bearish</span><small>of {sc.read} factors read; −1 all bearish … +1 all bullish</small>
        </div>
      )}
      <div className={m.tableWrap}><table className={m.table}>
        <thead><tr><th>Factor</th><th>Reading</th><th>Current</th><th>Average</th><th>Percentile</th><th>YoY change</th></tr></thead>
        <tbody>{rows.map(r => {
          const l = r.lines?.find(x => x.last) ?? r.lines?.[0];
          const st = r.status ?? (r.needs ? 'pending' : '');
          return [
            <tr key={r.id} className={m.row} onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
              <td>{r.factor}</td>
              <td><span className={`${m.pill} ${st === 'bullish' ? m.pillGood : st === 'bearish' ? m.pillBad : ''}`}>{st || '–'}</span></td>
              <td>{l?.last ? `${fmt(l.last.v)} ${l.units ?? ''}` : '–'}</td>
              <td>{fmt(r.stats?.average)}</td>
              <td>{r.stats?.pct_at_or_below !== undefined ? `${r.stats.pct_at_or_below}%` : '–'}</td>
              <td>{fmt(r.stats?.yoy_change)}</td>
            </tr>,
            open === r.id && (
              <tr key={`${r.id}-x`}><td colSpan={6}>
                {(r.bullish || r.bearish) && <p className={m.levels}><span className={m.good}>Bullish: {r.bullish ?? '–'}</span>
                  <span>Neutral: {r.neutral ?? '–'}</span><span className={m.bad}>Bearish: {r.bearish ?? '–'}</span></p>}
                {r.lines?.length ? <LineChart lines={r.lines} /> : <p className={m.muted}>Not recorded yet.</p>}
              </td></tr>
            ),
          ];
        })}</tbody>
      </table></div>
      <p className={m.muted}>Click a factor for its chart. Percentile: the share of its history at or below today’s reading.</p>
    </>
  );
}

// lines rebased to `base` at their common start (the latest first point among them), earlier points dropped
function indexed(lines: Line[], base: number): Line[] {
  const have = lines.filter(l => (l.points?.length ?? 0) > 1);
  if (!have.length) return lines;
  const start = Math.max(...have.map(l => l.points![0][0]));
  return have.map(l => {
    const pts = l.points!.filter(p => p[0] >= start);
    const first = pts[0]?.[1];
    return first ? { ...l, points: pts.map(p => [p[0], (p[1] / first) * base] as Pt) } : l;
  });
}

function Charts({ data }: { data: NonNullable<MacroData['dashboard']> }) {
  return (
    <>{(data.sections ?? []).map(sec => (
      <section key={sec.title}>
        <h3 className={m.h3}>{sec.title}</h3>
        <div className={m.chartGrid}>
          {sec.charts.map(c => (
            <figure key={c.id} className={m.figure}>
              <figcaption>{c.name}</figcaption>
              {c.lines?.some(l => (l.points?.length ?? 0) > 1)
                ? <LineChart lines={c.index ? indexed(c.lines, c.index) : c.lines} />
                : <p className={m.muted}>Not recorded yet.</p>}
            </figure>
          ))}
        </div>
      </section>
    ))}</>
  );
}

export default function UsMacro() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Charts');
  const [years, setYears] = useState<string>('10');
  const [data, setData] = useState<MacroData | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(async (y: string) => {
    try {
      const r = await fetch(`/api/macro/us?years=${y}`, { cache: 'no-store' });
      const d = await r.json() as MacroData;
      if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`);
      setData(d); setErr('');
    } catch (e) { setErr((e as Error).message); }
  }, []);
  useEffect(() => {
    let live = true;
    const run = () => { if (live) void load(years); };
    run();
    const t = setInterval(run, REFRESH_MS);
    return () => { live = false; clearInterval(t); };
  }, [years, load]);
  return (
    <div className={m.root}>
      <div className={m.head}>
        <h2>US Macro</h2>
        <div className={m.tabs} role="tablist">
          {TABS.map(t => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}
        </div>
        {tab !== 'Readings' && (
          <div className={m.tabs} aria-label="Lookback">
            {LOOKBACKS.map(([v, label]) => <button key={v} aria-pressed={years === v} onClick={() => setYears(v)}>{label}</button>)}
          </div>
        )}
        <small className={m.muted}>{data?.asof ? `Updated ${new Date(data.asof).toLocaleTimeString()}` : ''}</small>
      </div>
      {err && <p className={m.err}>Couldn’t load the macro data: {err}</p>}
      {!data ? (!err && <p className={m.muted}>Loading…</p>) : (
        <div className={m.body}>
          {tab === 'Readings' && <Readings list={data.readings?.readings ?? []} />}
          {tab === 'Factors' && data.factors && <Factors data={data.factors} />}
          {tab === 'Charts' && data.dashboard && <Charts data={data.dashboard} />}
        </div>
      )}
      <p className={m.foot}>Sources: FRED, Cboe, Yahoo Finance and sovereign ratings, recorded by the Arcium Data Hub.</p>
    </div>
  );
}
