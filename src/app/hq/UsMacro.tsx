'use client';

// /hq "Macro": the macro dashboard as an app window, for the nation picked in the selector (the United States by
// default; every economy of the global crisis flags, grouped by region). Charts: the nation's dashboard. Factors: the
// global crisis flags grid (the Macro_Workbook Flags sheet: every nation's checks red = bearish / green = bullish, the
// counts, the status and the crisis notes; click a nation to open it), then the nation's factor table (each factor
// bullish / neutral / bearish against its levels, with the overall score). Data from /api/macro/us (the Data Hub API's
// macro analytics); refreshed every five minutes while open.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import m from './macro.module.css';

type Pt = [number, number];
interface Line { name: string; expr?: string; units?: string; points?: Pt[]; dash?: boolean; color?: string; last?: { t: number; v: number } | null; missing?: string[] }
interface FactorRow {
  id: string; factor: string; bias?: string; kind?: string; status?: string; needs?: string | null; lines?: Line[];
  bullish?: string; neutral?: string; bearish?: string;
  stats?: { average?: number; pct_at_or_below?: number; yoy_change?: number };
}
interface Chart { id: string; name: string; lines?: Line[]; needs?: string | null; index?: number }
interface Nation { code: string; name: string; region: string; watch?: boolean }
interface FlagRow {
  code: string; name: string; region: string; asof: string | null; recorded: boolean; status: string | null; watch?: boolean;
  values: Record<string, number | null>; signals: Record<string, number | null>; pctiles?: Record<string, number | null>;
  notes: Record<string, string>; note_signals: Record<string, number | null>;
  bear: number | null; bull: number | null;
}
interface FlagsData {
  asof: string | null; regions: string[]; rows: FlagRow[];
  checks: { key: string; title: string; unit: string; help: string; group?: string }[]; notes: { key: string; title: string; help: string }[];
}
interface Headline {
  time: string; code: string; name: string; region: string; watch: boolean; kind: string; title: string; source: string; link: string;
}
interface NewsData { hours: number; asof: string | null; rows: Headline[] }
interface MonthStat { up: number; mean: number; std: number; min: number; max: number; n: number }
interface SeasonalItem {
  symbol: string; name: string; pending?: boolean; years?: number; months?: MonthStat[];
  thisYear?: (number | null)[]; partial?: number; ytd?: number | null; avgYtd?: number | null;
}
interface MacroData {
  asof: string | null; years: number | 'max'; error?: string; nation: string; view?: string; nations: Nation[]; flags: FlagsData | null;
  news: NewsData | null;
  cycle: { phases: { phase: string; etfs: string[]; missing: string[]; points: Pt[]; change13?: number | null; change52?: number | null }[] } | null;
  assets?: { symbol: string; name: string; points: Pt[]; change13: number | null; change52: number | null }[];
  seasonals?: { group: string; items: SeasonalItem[] }[];
  sectors?: { symbol: string; name: string; years: number | null; months: MonthStat[] | null }[];
  factors: { rows?: FactorRow[]; score?: { bullish: number; neutral: number; bearish: number; read: number; score: number } } | null;
  dashboard: { sections?: { title: string; charts: Chart[] }[] } | null;
}

const TABS = ['Charts', 'Factors', 'Cycle'] as const;
const LOOKBACKS = [['1', '1y'], ['5', '5y'], ['10', '10y'], ['20', '20y'], ['max', 'Max']] as const;
// the validated categorical order (dataviz reference palette, light): blue, orange, aqua, yellow, magenta, green, violet, red
const COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const REFRESH_MS = 5 * 60_000;

const fmt = (v: number | undefined | null, d = 2) =>
  v === undefined || v === null || !Number.isFinite(v) ? '–' : v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
// a line the catalog names by its expression (fred:DGS2, price:TLT / price:DBC): its series ids
const label = (name: string) => (/^[a-z]+:/.test(name) ? name.replace(/\b[a-z]+:/g, '').replace(/@yoy/g, ' y/y').replace(/@\w+/g, '') : name);
const withUnits = (v: number, u?: string) =>
  (u === '$' ? `$${fmt(v)}` : `${fmt(v)}${!u ? '' : /^[a-z]/i.test(u) ? ` ${u}` : u}`);
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

// a series whose source stopped: its last point is older than its own cadence allows (daily 10 days, weekly 3 weeks,
// monthly 100 days, quarterly 200 days, yearly 500): the date it stopped, else null
const DAY_MS = 86_400_000;
function staleSince(pts: Pt[] | undefined): string | null {
  if (!pts || pts.length < 3) return null;
  const gaps = pts.slice(1).map((p, i) => p[0] - pts[i][0]).sort((a, b) => a - b);
  const step = gaps[Math.floor(gaps.length / 2)];
  const limit = (step < 3 * DAY_MS ? 10 : step < 10 * DAY_MS ? 21 : step < 45 * DAY_MS ? 100 : step < 120 * DAY_MS ? 200 : 500) * DAY_MS;
  const last = pts[pts.length - 1][0];
  return Date.now() - last > limit ? new Date(last).toLocaleDateString(undefined, { year: 'numeric', month: 'short' }) : null;
}

// ── the line chart ──────────────────────────────────────────────────────────────────────────────────────────────────
// One y-axis always: lines on scales that barely overlap (an index and its volatility) are drawn as stacked panels
// sharing the time axis, never on two y-scales. 2px lines in the validated categorical order (COLORS), nice-number
// grid, year / month ticks, a crosshair that snaps to the nearest date with a tooltip of every series, end labels for
// up to four lines, and a soft fill under a lone series.

type Scale = { lo: number; hi: number; ticks: number[] };
function niceStep(span: number, n: number): number {
  const raw = span / n, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
}
function scaleOf(vals: number[]): Scale {
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (lo === hi) { lo -= Math.abs(lo) * 0.05 || 1; hi += Math.abs(hi) * 0.05 || 1; }
  const step = niceStep(hi - lo, 4);
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = a; v <= b + step / 2; v += step) ticks.push(+v.toPrecision(12));
  return { lo: a, hi: b, ticks };
}
// lines whose ranges barely overlap belong on separate panels
function apart(a: number[], b: number[]): boolean {
  const [alo, ahi, blo, bhi] = [Math.min(...a), Math.max(...a), Math.min(...b), Math.max(...b)];
  const inter = Math.min(ahi, bhi) - Math.max(alo, blo);
  return inter / Math.max(1e-9, Math.min(ahi - alo, bhi - blo)) < 0.3;
}
function timeTicks(t0: number, t1: number): { t: number; label: string }[] {
  const years = (t1 - t0) / (365.25 * DAY_MS);
  const out: { t: number; label: string }[] = [];
  if (years >= 2) {
    const every = years > 30 ? 10 : years > 14 ? 5 : years > 6 ? 2 : 1;
    for (let y = Math.ceil(new Date(t0).getUTCFullYear() / every) * every; ; y += every) {
      const t = Date.UTC(y, 0, 1);
      if (t > t1) break;
      if (t >= t0) out.push({ t, label: String(y) });
    }
  } else {
    const every = years > 1 ? 3 : years > 0.4 ? 2 : 1;
    const d = new Date(t0);
    for (let k = 0; ; k++) {
      const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1 + k * every, 1);
      if (t > t1) break;
      const dt = new Date(t);
      out.push({ t, label: dt.getUTCMonth() === 0 ? String(dt.getUTCFullYear()) : dt.toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' }) });
    }
  }
  return out;
}
const tickFmt = (v: number, s: Scale) => {
  const step = s.ticks.length > 1 ? s.ticks[1] - s.ticks[0] : 1;
  const d = step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(step)));
  return Math.abs(v) >= 10_000 ? `${fmt(v / 1000, 0)}k` : fmt(v, d);
};
const short = (l: Line) => {
  const n = label(l.name);
  return n.length > 18 ? `${n.slice(0, 17)}…` : n;
};

function LineChart({ lines }: { lines: Line[] }) {
  const drawn = useMemo(() => lines.filter(l => (l.points?.length ?? 0) > 1), [lines]);
  const panels = useMemo(() => {
    if (drawn.length === 2 && apart(drawn[0].points!.map(p => p[1]), drawn[1].points!.map(p => p[1]))) {
      return [[0], [1]];
    }
    return [drawn.map((_, i) => i)];
  }, [drawn]);
  const [hover, setHover] = useState<number | null>(null);    // a time
  if (!drawn.length) return <p className={m.muted}>No data in this window.</p>;
  const all = drawn.flatMap(l => l.points!);
  const t0 = Math.min(...all.map(p => p[0])), t1raw = Math.max(...all.map(p => p[0]));
  const t1 = t1raw === t0 ? t0 + 1 : t1raw;
  const near = (pts: Pt[], t: number) => pts.reduce((a, p) => (Math.abs(p[0] - t) < Math.abs(a[0] - t) ? p : a), pts[0]);
  // the crosshair snaps to the nearest date of the first line
  const snap = hover === null ? null : near(drawn[0].points!, hover)[0];
  return (
    <div className={m.chartWrap}>
      {panels.map((idx, pi) => (
        <Panel key={pi} lines={idx.map(i => ({ l: drawn[i], color: drawn[i].color ?? COLORS[i % COLORS.length] }))} t0={t0} t1={t1}
          snap={snap} setHover={setHover} near={near} short={panels.length === 1 && drawn.length <= 4}
          height={panels.length > 1 ? 130 : 210} last={pi === panels.length - 1} />
      ))}
      {drawn.length > 1 && (
        <div className={m.legend}>
          {drawn.map((l, i) => {
            const p = snap !== null ? near(l.points!, snap) : l.points![l.points!.length - 1];
            const stale = staleSince(l.points);
            return (
              <span key={l.name}><i style={{ background: l.color ?? COLORS[i % COLORS.length] }} />
                {l.expr ? label(l.expr) : label(l.name)}
                <b>{withUnits(p[1], l.units)}</b>
                {stale && <small className={m.stale} title="The source stopped updating">stale since {stale}</small>}</span>
            );
          })}
        </div>
      )}
      {drawn.length === 1 && staleSince(drawn[0].points) && (
        <small className={m.stale} title="The source stopped updating">stale since {staleSince(drawn[0].points)}</small>
      )}
    </div>
  );
}

function Panel({ lines, t0, t1, snap, setHover, near, short: withLabels, height, last }: {
  lines: { l: Line; color: string }[]; t0: number; t1: number; snap: number | null;
  setHover: (t: number | null) => void; near: (pts: Pt[], t: number) => Pt; short: boolean; height: number; last: boolean;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const W = 640, H = height, L = 52, R = withLabels && lines.length > 1 ? 118 : 14, T = 10, B = last ? 24 : 8;
  const sc = scaleOf(lines.flatMap(({ l }) => l.points!.map(p => p[1])));
  const x = (t: number) => L + ((t - t0) / (t1 - t0)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - sc.lo) / (sc.hi - sc.lo)) * (H - T - B);
  const move = (e: React.PointerEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(t0 + Math.min(1, Math.max(0, (px - L) / (W - L - R))) * (t1 - t0));
  };
  // end labels, pushed apart so they never overlap
  const ends = lines.map(({ l, color }) => ({ color, text: short(l), y: y(l.points![l.points!.length - 1][1]) }))
    .sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 13);
  const single = lines.length === 1;
  const gid = `g${Math.round(t0 / 1000)}${lines[0].l.name.length}${height}`;
  const tip = snap !== null ? lines.map(({ l, color }) => ({ color, name: l.expr ? label(l.expr) : label(l.name), p: near(l.points!, snap), units: l.units })) : null;
  const tipLeft = snap !== null ? (x(snap) / W) * 100 : 0;
  return (
    <div className={m.panel}>
      <svg ref={ref} className={m.chart} viewBox={`0 0 ${W} ${H}`} onPointerMove={move} onPointerLeave={() => setHover(null)}
        role="img" aria-label={lines.map(({ l }) => label(l.name)).join(', ')}>
        {single && (
          <defs><linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={lines[0].color} stopOpacity={0.16} />
            <stop offset="100%" stopColor={lines[0].color} stopOpacity={0} />
          </linearGradient></defs>
        )}
        {sc.ticks.map(v => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className={v === 0 && sc.lo < 0 ? m.zero : m.grid} />
            <text x={L - 8} y={y(v) + 4} textAnchor="end" className={m.axis}>{tickFmt(v, sc)}</text>
          </g>
        ))}
        {last && timeTicks(t0, t1).map(k => (
          <text key={k.t} x={x(k.t)} y={H - 6} textAnchor="middle" className={m.axis}>{k.label}</text>
        ))}
        {single && (
          <path fill={`url(#${gid})`} d={`M${x(lines[0].l.points![0][0])},${y(sc.lo)} ${lines[0].l.points!.map(p => `L${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ')} L${x(lines[0].l.points![lines[0].l.points!.length - 1][0])},${y(sc.lo)} Z`} />
        )}
        {lines.map(({ l, color }) => (
          <polyline key={l.name} fill="none" stroke={color} strokeWidth={l.dash ? 1.25 : 2} strokeDasharray={l.dash ? '4 3' : undefined}
            strokeLinejoin="round" strokeLinecap="round"
            points={l.points!.map(p => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ')} />
        ))}
        {withLabels && lines.length > 1 && ends.map(e => (
          <g key={e.text}>
            <circle cx={W - R + 6} cy={e.y} r={3.5} fill={e.color} />
            <text x={W - R + 13} y={e.y + 4} className={m.endLabel}>{e.text}</text>
          </g>
        ))}
        {snap !== null && (
          <g>
            <line x1={x(snap)} x2={x(snap)} y1={T} y2={H - B} className={m.cursor} />
            {tip!.map(s => (
              <circle key={s.name} cx={x(s.p[0])} cy={y(s.p[1])} r={4.5} fill={s.color} className={m.dot} />
            ))}
          </g>
        )}
      </svg>
      {tip && (
        <div className={m.tip} style={tipLeft > 60 ? { right: `${100 - tipLeft + 2}%` } : { left: `${tipLeft + 2}%` }}>
          <div className={m.tipDate}>{day(tip[0].p[0])}</div>
          {tip.map(s => (
            <div key={s.name} className={m.tipRow}><i style={{ background: s.color }} /><b>{withUnits(s.p[1], s.units)}</b><span>{s.name}</span></div>
          ))}
        </div>
      )}
    </div>
  );
}

// a flag cell as the sheet shows it: points to 2 places, moves as %, percentiles as whole %
function cell(v: number | null | undefined, unit: string): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'n/a';
  if (unit === 'pct') return `${(v * 100).toFixed(1)}%`;
  if (unit === 'pctile') return `${Math.round(v * 100)}%`;
  return fmt(v);
}
const sigClass = (s: number | null | undefined) => (s === -1 ? m.cBear : s === 1 ? m.cBull : s === null || s === undefined ? m.cNa : '');
const STATUS_CLASS: Record<string, string> = {
  'Crisis warning': m.sCrisis, Watch: m.sWatch, Neutral: m.sNeutral, Bullish: m.sBull, Monitoring: m.sMonitor,
};
const pctTitle = (q: number | null | undefined) => (q === null || q === undefined ? undefined
  : `${Math.round(q * 100)}th percentile of its own history`);
const WATCH_CHECKS = new Set(['yield_curve']);     // the only check a monitor-only nation keeps

// the crisis columns: the sovereign rating as text, then one narrow flag column per news category: ⚑ and the
// nation's headline count (48 hours); red when the matching crisis note flags and an article of that kind is in the 48 hours (GDACS quake alert, WHO outbreak,
// GDELT war escalation); Financial shows only on a financial-crisis signal (put/call above 1.20, an inverted curve or a sovereign downgrade, made or expected). The flag opens those headlines in the news viewer.
const TEXT_NOTES = ['rating', 'rating_prev'];
// a nation's financial-crisis signal, or null: put/call above 1.20, an inverted curve (its lowest spread below 0), or a
// sovereign downgrade (in the last 30 days, or a negative outlook: a downgrade expected)
function financialSignal(r: FlagRow): string | null {
  const pc = r.values.put_call, curve = r.values.yield_curve;
  const out = [];
  if (r.note_signals.rating === -1) {
    const t = r.notes.rating ?? '';
    out.push(t.includes('NEGATIVE OUTLOOK') ? `sovereign downgrade expected (${t.replace(/^▼ NEGATIVE OUTLOOK · /, '')}, negative outlook)`
      : `sovereign downgrade (${t.replace(/^▼ DOWNGRADE · /, '')})`);
  }
  if (pc !== null && pc !== undefined && pc > 1.2) out.push(`put/call ${fmt(pc)} (above 1.20: extreme fear)`);
  if (curve !== null && curve !== undefined && curve < 0) out.push(`yield curve inverted (${fmt(curve)} pp)`);
  return out.length ? `Financial crisis signal: ${out.join(' and ')}` : null;
}
const FLAG_COLS = [
  { key: 'disaster', title: 'Disaster', note: 'quake' }, { key: 'war', title: 'War', note: 'conflict' },
  { key: 'pandemic', title: 'Pandemic', note: 'outbreak' }, { key: 'financial', title: 'Financial', note: 'rating' },
] as const;
interface NewsFocus { code: string; kinds: readonly string[]; at: number }

function Flags({ data, nation, onPick, news, onFocus }: {
  data: FlagsData; nation: string; onPick: (code: string) => void; news: Headline[];
  onFocus: (code: string, kinds: readonly string[]) => void;
}) {
  const notes = data.notes.filter(n => TEXT_NOTES.includes(n.key));
  const cols = data.checks.length + 3 + notes.length + FLAG_COLS.length;
  // the checks' groups as runs of neighbouring columns (Growth, Jobs, Prices …); each run starts with a divider
  const groups: { name: string; span: number }[] = [];
  const starts = new Set<string>();
  for (const c of data.checks) {
    const g = c.group ?? 'Checks';
    if (groups.length && groups[groups.length - 1].name === g) groups[groups.length - 1].span++;
    else { groups.push({ name: g, span: 1 }); starts.add(c.key); }
  }
  const divide = (key: string) => (starts.has(key) ? m.groupStart : '');
  return (
    <section>
      <h3 className={m.h3}>Crisis flags</h3>
      <div className={m.sheetWrap}><table className={m.sheet}>
        <thead>
          <tr className={m.band}>
            <th />
            <th colSpan={3}>Summary</th>
            {groups.map(g => <th key={g.name} colSpan={g.span} className={m.groupStart}>{g.name}</th>)}
            <th colSpan={notes.length} className={m.groupStart}>Sovereign rating</th>
            <th colSpan={FLAG_COLS.length} className={m.groupStart}>Crisis news (⚑ articles 48h · last 24h)</th>
          </tr>
          <tr>
            <th className={m.sticky}>Economy</th>
            <th>Status</th><th>Bearish</th><th>Bullish</th>
            {data.checks.map(c => <th key={c.key} title={c.help} className={divide(c.key)}>{c.title}</th>)}
            {notes.map((n, i) => (
              <th key={n.key} title={n.help} className={`${m.noteHead} ${i === 0 ? m.groupStart : ''}`}>{n.title}</th>
            ))}
            {FLAG_COLS.map((f, i) => (
              <th key={f.key} className={`${m.flagCol} ${i === 0 ? m.groupStart : ''}`}
                title={`${f.title} headlines naming the nation (48 hours); red when ${data.notes.find(n => n.key === f.note)?.help ?? 'its crisis note flags'}`}>
                {f.title}</th>
            ))}
          </tr>
        </thead>
        <tbody>{data.regions.map(region => {
          const rows = data.rows.filter(r => r.region === region);
          if (!rows.length) return null;
          return [
            region !== 'Global' && <tr key={`h-${region}`} className={m.region}><td colSpan={cols}>{region}</td></tr>,
            ...rows.map(r => (
              <tr key={r.code} className={`${m.sheetRow} ${r.code === nation ? m.picked : ''} ${r.watch ? m.watchRow : ''}`}
                onClick={() => onPick(r.code)}
                title={`${r.watch ? 'Monitor only: yield curve, sovereign rating and crisis news. ' : ''}${
                  r.recorded ? `Flags as of ${r.asof ? day(Date.parse(r.asof)) : '–'}` : 'Not recorded yet'}`}>
                <td className={`${m.sticky} ${r.watch ? m.watchName : ''}`}>{r.name}</td>
                <td className={`${m.status} ${STATUS_CLASS[r.status ?? ''] ?? ''}`}>{r.status ?? (r.recorded ? '–' : 'pending')}</td>
                <td className={`${m.num} ${r.watch ? m.off : (r.bear ?? 0) > 0 ? m.redText : ''}`}>{r.watch ? '' : r.bear ?? '–'}</td>
                <td className={`${m.num} ${r.watch ? m.off : (r.bull ?? 0) > 0 ? m.greenText : ''}`}>{r.watch ? '' : r.bull ?? '–'}</td>
                {data.checks.map(c => (r.watch && !WATCH_CHECKS.has(c.key)
                  ? <td key={c.key} className={`${m.off} ${divide(c.key)}`} />
                  : <td key={c.key} className={`${m.num} ${sigClass(r.signals[c.key])} ${divide(c.key)}`}
                      title={pctTitle(r.pctiles?.[c.key])}>{cell(r.values[c.key], c.unit)}</td>
                ))}
                {notes.map((n, i) => (
                  <td key={n.key} className={`${m.note} ${i === 0 ? m.groupStart : ''} ${r.note_signals[n.key] === -1 ? m.redText : r.note_signals[n.key] === 1 ? m.greenText : ''}`}
                    title={r.notes[n.key] || undefined}>{r.notes[n.key] || ''}</td>
                ))}
                {FLAG_COLS.map((f, i) => {
                  const mine = news.filter(h => h.code === r.code && h.kind === f.key);
                  const hits = mine.length;
                  const today = mine.filter(h => Date.now() - Date.parse(h.time) <= 86_400_000).length;
                  // Financial flags only on a financial-crisis signal: put/call above 1.20 (extreme fear), an inverted
                  // yield curve (any spread below 0) or a sovereign downgrade (made or expected); its headlines show only then
                  const fin = f.key === 'financial' ? financialSignal(r) : null;
                  // a crisis is active only with an article of its kind in the last 48 hours
                  const flagged = hits > 0 && (f.key === 'financial' ? !!fin : r.note_signals[f.note] === -1);
                  if (f.key === 'financial' && !fin) return <td key={f.key} className={`${m.flagCol} ${i === 0 ? m.groupStart : ''}`} />;
                  const text = [fin ?? r.notes[f.note], `${hits} ${f.key} article${hits === 1 ? '' : 's'} in 48h, ${today} in the last 24h`]
                    .filter(Boolean).join(' · ');
                  return (
                    <td key={f.key} className={`${m.flagCol} ${i === 0 ? m.groupStart : ''}`} title={text}>
                      {(hits > 0 || flagged) && (
                        <button className={flagged ? m.flagLink : m.flagQuiet}
                          onClick={e => { e.stopPropagation(); onFocus(r.code, [f.key]); }}>⚑ {hits}<small className={m.flag24}> · {today}</small></button>
                      )}
                    </td>
                  );
                })}
              </tr>
            )),
          ];
        })}</tbody>
      </table></div>
      <p className={m.muted}>Each check is ranked against its own full history: above its 70th percentile or below its 30th
        flags bullish or bearish (the direction depends on the check; hover a heading for its rule, a cell for its
        percentile). An inverted yield curve and the Sahm rule (0.50+) flag bearish on their own. Capacity and
        put/call use classic bands instead: capacity 75–90% bullish, above 90% or below 75% bearish; put/call above 1.20
        bullish, below 0.66 bearish. Click a nation to open
        its charts and factors; click a ⚑ to read that nation’s headlines of that kind (red: the crisis note flags — a GDACS quake alert, a WHO outbreak notice, a GDELT war escalation; Financial appears only on a financial-crisis signal: put/call above 1.20, an inverted yield curve, or a sovereign downgrade in the last 30 days or a negative outlook; hover for its text). A crisis is active (red, and counted in Status) only while the nation has an article of that kind in the last 48 hours; WHO outbreak notices count as pandemic articles. Status: Crisis
        warning when bearish flags are over 75% of the flags or any crisis note flags; otherwise Bullish, Neutral or Watch on
        (bullish − bearish) ÷ flags against ±20%. GDP and the GDP estimate count double. n/a: no current figure.
        Greyed nations are monitor only (too little published data for the checks): their yield curve, sovereign rating
        and crisis news are watched, and their status is Crisis warning when a crisis note flags, else Monitoring.
        {data.asof ? ` Flags as of ${day(Date.parse(data.asof))}.` : ''}</p>
    </section>
  );
}

const KINDS = ['war', 'unrest', 'disaster', 'pandemic', 'financial'] as const;
const KIND_CLASS: Record<string, string> = {
  war: m.kWar, unrest: m.kUnrest, disaster: m.kDisaster, pandemic: m.kPandemic, financial: m.kFinancial,
};
const ago = (iso: string) => {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return min < 60 ? `${min}m` : min < 48 * 60 ? `${Math.floor(min / 60)}h` : `${Math.floor(min / 1440)}d`;
};

// the crisis news feed, one column: a nation selector (all nations, the monitor-only ones, or one nation), then a
// clickable row per nation (count, kinds, latest) that opens its categories, each of which opens its headlines
function News({ data, nations, onPick, focus }: {
  data: NewsData; nations: Nation[]; onPick: (code: string) => void; focus: NewsFocus | null;
}) {
  const [scope, setScope] = useState('all');           // 'all', 'watch' or a nation code
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [seen, setSeen] = useState<NewsFocus | null>(null);
  const box = useRef<HTMLElement>(null);
  if (focus !== seen) {                                // a flag in the grid: that nation, its categories open
    setSeen(focus);
    if (focus) {
      setScope(focus.code);
      setOpen(new Set([focus.code, ...focus.kinds.map(k => `${focus.code}:${k}`)]));
    }
  }
  useEffect(() => { if (focus) box.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [focus]);
  const regions = [...new Set(nations.map(n => n.region))];
  const count = (code: string) => data.rows.filter(r => r.code === code).length;
  const rows = data.rows.filter(r => (scope === 'all' ? true : scope === 'watch' ? r.watch : r.code === scope));
  const byNation: { code: string; name: string; watch: boolean; items: Headline[] }[] = [];
  for (const r of rows) {                              // rows are newest first, so nations order by latest headline
    let g = byNation.find(x => x.code === r.code);
    if (!g) { g = { code: r.code, name: r.name, watch: r.watch, items: [] }; byNation.push(g); }
    g.items.push(r);
  }
  const single = scope !== 'all' && scope !== 'watch';
  const isOpen = (k: string) => open.has(k);
  const toggle = (k: string) => setOpen(s => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  return (
    <section ref={box}>
      <h3 className={m.h3}>Crisis news</h3>
      <div className={m.newsBar}>
        <label className={m.pick}>
          <span>Show</span>
          <select value={scope} onChange={e => setScope(e.target.value)} aria-label="News nations">
            <option value="all">All nations ({data.rows.length})</option>
            <option value="watch">Monitor-only nations ({data.rows.filter(r => r.watch).length})</option>
            {regions.map(rg => (
              <optgroup key={rg} label={rg}>
                {nations.filter(n => n.region === rg).map(n => (
                  <option key={n.code} value={n.code}>{n.name} ({count(n.code)})</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <span className={m.muted}>{rows.length} headlines from {byNation.length} nation{byNation.length === 1 ? '' : 's'} in
          the last {data.hours} hours (WHO outbreak notices included)</span>
      </div>
      <div className={m.newsWrap}>
        {!byNation.length && <p className={`${m.muted} ${m.newsEmpty}`}>No crisis headlines in the last {data.hours} hours.</p>}
        {byNation.map(g => {
          const nOpen = single || isOpen(g.code);
          return (
            <div key={g.code} className={m.kindGroup}>
              <button className={`${m.kindHead} ${m.nationHead}`} aria-expanded={nOpen} onClick={() => !single && toggle(g.code)}>
                <span className={m.chev}>{nOpen ? '▾' : '▸'}</span>
                <span className={`${m.nationName} ${g.watch ? m.watchName : ''}`}>{g.name}</span>
                <b>{g.items.length}</b>
                {KINDS.filter(k => g.items.some(r => r.kind === k)).map(k => (
                  <span key={k} className={`${m.kind} ${KIND_CLASS[k]}`}>{k} {g.items.filter(r => r.kind === k).length}</span>
                ))}
                <span className={m.latest}>{ago(g.items[0].time)} ago · {g.items[0].title}</span>
              </button>
              {nOpen && (
                <div className={m.nationBody}>
                  {focus && focus.code === g.code && focus.kinds.filter(k => !g.items.some(r => r.kind === k)).map(k => (
                    <p key={`none-${k}`} className={m.muted}>No {k} articles for {g.name} in the last {data.hours} hours.</p>
                  ))}
                  {KINDS.filter(k => g.items.some(r => r.kind === k)).map(k => {
                    const items = g.items.filter(r => r.kind === k);
                    const key = `${g.code}:${k}`;
                    return (
                      <div key={k} className={m.kindGroup}>
                        <button className={m.kindHead} aria-expanded={isOpen(key)} onClick={() => toggle(key)}>
                          <span className={m.chev}>{isOpen(key) ? '▾' : '▸'}</span>
                          <span className={`${m.kind} ${KIND_CLASS[k]}`}>{k}</span>
                          <b>{items.length}</b>
                          <span className={m.latest}>{ago(items[0].time)} ago · {items[0].title}</span>
                        </button>
                        {isOpen(key) && (
                          <ul className={m.news}>{items.map(r => (
                            <li key={`${r.time}-${r.title}`}>
                              <time dateTime={r.time} title={new Date(r.time).toLocaleString()}>{ago(r.time)}</time>
                              {r.link
                                ? <a href={r.link} target="_blank" rel="noopener noreferrer">{r.title}</a>
                                : <span>{r.title}</span>}
                              {r.source && <small>{r.source}</small>}
                            </li>
                          ))}</ul>
                        )}
                      </div>
                    );
                  })}
                  <button className={m.openNation} onClick={() => onPick(g.code)}>Open {g.name}’s flags and factors</button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <p className={m.muted}>Click a nation to see its crisis categories, and a category to see its headlines. Google News
        headlines naming the nation with crisis terms, checked every 15 minutes; matched by keyword, so some are not crises.</p>
    </section>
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
        <thead><tr><th>Factor</th><th>Current</th><th>Reading</th><th>Average</th><th>Percentile</th><th>YoY change</th></tr></thead>
        <tbody>{rows.map(r => {
          const l = r.lines?.find(x => x.last) ?? r.lines?.[0];
          const st = r.status ?? (r.needs ? 'pending' : '');
          return [
            <tr key={r.id} className={m.row} onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
              <td>{r.factor}</td>
              <td>{l?.last ? `${fmt(l.last.v)} ${l.units ?? ''}` : '–'}
                {staleSince(l?.points) && <small className={m.stale} title="The source stopped updating"> stale since {staleSince(l?.points)}</small>}</td>
              <td><span className={`${m.pill} ${st === 'bullish' ? m.pillGood : st === 'bearish' ? m.pillBad : ''}`}>{st || '–'}</span></td>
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

// the Cycle tab: the four business-cycle phase benchmarks (each a volatility-weighted index of its sector funds),
// rebased to 100 at the window's start on one chart, and which phase leads: the strongest move over the last 13 weeks
const WEEK = 7 * 86_400_000;
function changeOver(pts: Pt[], ms: number): number | null {
  if (pts.length < 2) return null;
  const last = pts[pts.length - 1];
  const then = [...pts].reverse().find(p => p[0] <= last[0] - ms);
  return then ? last[1] / then[1] - 1 : null;
}
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const pctS = (v: number | null | undefined, d = 1) =>
  (v === null || v === undefined ? '–' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(d)}%`);
// a seasonal chart as side-by-side bars for each month: the average return (dark green up, red down) and this year's
// return (light orange up, dark blue down; the current month, to date, outlined), over the average's 2-sigma band in grey;
// one value axis in %, hover a month for its numbers
const AVG_UP = '#0b6b38', AVG_DN = '#c62828', CUR_UP = '#f5a54a', CUR_DN = '#1f3f8f', BAND = '#8a94a0';
function MonthChart({ it, year }: { it: SeasonalItem; year: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const ms = it.months!, ty = it.thisYear ?? [];
  const W = 640, H = 230, L = 52, R = 14, T = 12, B = 26;
  const sc = scaleOf([0, ...ms.flatMap(s => [s.mean + 2 * s.std, s.mean - 2 * s.std]), ...ty.filter((v): v is number => v !== null)]
    .map(v => v * 100));
  const bw = (W - L - R) / 12, gap = 2, barW = (bw - 10 - gap) / 2;
  const y = (v: number) => T + (1 - (v * 100 - sc.lo) / (sc.hi - sc.lo)) * (H - T - B);
  const bar = (x0: number, v: number, fill: string, partial = false) => {
    const y0 = y(0), y1 = y(v);
    return <rect x={x0} y={Math.min(y0, y1)} width={barW} height={Math.max(1, Math.abs(y1 - y0))} rx={2}
      fill={partial ? '#fff' : fill} stroke={partial ? fill : 'none'} strokeWidth={partial ? 1.5 : 0} strokeDasharray={partial ? '3 2' : undefined} />;
  };
  // the 2-sigma band, stepped across each month so it reads as a shaded range behind the bars
  const upper = ms.flatMap((s, mo) => [`${L + bw * mo},${y(s.mean + 2 * s.std).toFixed(1)}`, `${L + bw * (mo + 1)},${y(s.mean + 2 * s.std).toFixed(1)}`]);
  const lower = ms.flatMap((s, mo) => [`${L + bw * mo},${y(s.mean - 2 * s.std).toFixed(1)}`, `${L + bw * (mo + 1)},${y(s.mean - 2 * s.std).toFixed(1)}`]).reverse();
  const band = `M${upper.join(' L')} L${lower.join(' L')} Z`;
  const h = hover !== null ? ms[hover] : null;
  return (
    <div className={m.chartWrap}>
      <div className={m.panel}>
        <svg className={m.chart} viewBox={`0 0 ${W} ${H}`} onPointerLeave={() => setHover(null)} role="img"
          aria-label={`${it.name}: average monthly return and ${year} by month, as bars, over the average's 2-sigma band`}>
          {sc.ticks.map(v => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={y(v / 100)} y2={y(v / 100)} className={v === 0 ? m.zero : m.grid} />
              <text x={L - 8} y={y(v / 100) + 4} textAnchor="end" className={m.axis}>{`${+v.toFixed(1)}%`}</text>
            </g>
          ))}
          {MONTHS.map((mo, i) => <text key={mo} x={L + bw * (i + 0.5)} y={H - 8} textAnchor="middle" className={m.axis}>{mo}</text>)}
          {hover !== null && <rect x={L + bw * hover} y={T} width={bw} height={H - T - B} className={m.monthHover} />}
          <path d={band} fill={BAND} fillOpacity={0.14} stroke={BAND} strokeWidth={1} strokeDasharray="4 3" />
          {ms.map((s, mo) => {
            const xa = L + bw * mo + 5, xc = xa + barW + gap, v = ty[mo];
            return (
              <g key={mo}>
                {bar(xa, s.mean, s.mean >= 0 ? AVG_UP : AVG_DN)}
                {v !== null && v !== undefined && bar(xc, v, v >= 0 ? CUR_UP : CUR_DN, mo === it.partial)}
              </g>
            );
          })}
          {MONTHS.map((mo, i) => (
            <rect key={mo} x={L + bw * i} y={T} width={bw} height={H - T - B} fill="transparent" onPointerEnter={() => setHover(i)} />
          ))}
        </svg>
        {h && hover !== null && (
          <div className={m.tip} style={{ left: `${Math.min(70, ((L + bw * (hover + 0.5)) / W) * 100)}%` }}>
            <div className={m.tipDate}>{MONTHS[hover]} · {h.n} years</div>
            <div className={m.tipRow}><i style={{ background: h.mean >= 0 ? AVG_UP : AVG_DN }} /><span>Average</span><b>{pctS(h.mean, 2)}</b></div>
            <div className={m.tipRow}><span>±2σ band</span><b>{pctS(h.mean - 2 * h.std)} to {pctS(h.mean + 2 * h.std)}</b></div>
            <div className={m.tipRow}><span>Range</span><b>{pctS(h.min)} to {pctS(h.max)}</b></div>
            <div className={m.tipRow}><i style={{ background: (ty[hover] ?? 0) >= 0 ? CUR_UP : CUR_DN }} />
              <span>{year}{hover === it.partial ? ' (to date)' : ''}</span>
              <b>{ty[hover] === null || ty[hover] === undefined ? '–' : pctS(ty[hover], 2)}</b></div>
            <div className={m.tipRow}><span>Up</span><b>{Math.round(h.up * 100)}% of years</b></div>
          </div>
        )}
      </div>
      <div className={m.legend}>
        <span><i className={m.barSwatch} style={{ background: AVG_UP }} /><i className={m.barSwatch} style={{ background: AVG_DN }} />Average month ({it.years}y), up / down</span>
        <span><i className={m.barSwatch} style={{ background: BAND, opacity: 0.35 }} />±2σ band</span>
        <span><i className={m.barSwatch} style={{ background: CUR_UP }} /><i className={m.barSwatch} style={{ background: CUR_DN }} />{year}, up / down (current month outlined)</span>
      </div>
    </div>
  );
}

// the sector funds' table: for each fund, its lowest, average and highest return and its share of up years, by month
const SECTOR_STATS = [['min', 'Min'], ['mean', 'Avg'], ['max', 'Max'], ['up', 'Prob. up']] as const;
// a month's share of up years (whole percent): over 67 dark green, 60–67 green, 33–40 red, 33 or under dark red
const upClass = (p: number) => p > 67 ? m.upBest : p >= 60 ? m.upGood : p <= 33 ? m.upWorst : p <= 40 ? m.upBad : '';

function SectorTable({ sectors }: { sectors: NonNullable<MacroData['sectors']> }) {
  return (
    <div className={m.tableWrap}><table className={`${m.table} ${m.monthTable} ${m.sectorTable}`}>
      <thead><tr><th>Fund</th><th />{MONTHS.map(mo => <th key={mo}>{mo}</th>)}</tr></thead>
      {sectors.map(s => (
        <tbody key={s.symbol} className={m.sectorGroup}>{SECTOR_STATS.map(([k, name], i) => (
          <tr key={k}>
            {i === 0 && <td rowSpan={4} className={m.sectorName}><b>{s.symbol}</b><small>{s.name}</small>
              <small>{s.years ? `${s.years} years` : 'recording'}</small></td>}
            <td className={m.statName}>{name}</td>
            {MONTHS.map((mo, j) => {
              const st = s.months?.[j];
              if (!st) return <td key={mo}>–</td>;
              const v = st[k];
              return k === 'up'
                ? <td key={mo} className={upClass(Math.round(v * 100))}>{Math.round(v * 100)}%</td>
                : <td key={mo} className={k === 'mean' ? (v >= 0 ? m.greenText : m.redText) : m.muted}>{pctS(v)}</td>;
            })}
          </tr>
        ))}</tbody>
      ))}
    </table></div>
  );
}

// the seasonal charts (each month's average with its band, and this year by month) and the sector funds' table
function Seasonals({ groups, sectors }: { groups: NonNullable<MacroData['seasonals']>; sectors: NonNullable<MacroData['sectors']> }) {
  const year = new Date().getFullYear();
  return (
    <>{groups.map(g => (
      <section key={g.group}>
        <h3 className={m.h3}>Seasonals: {g.group} (average return by month, ±2σ, and {year} by month)</h3>
        <div className={m.chartGrid}>
          {g.items.map(it => (
            <figure key={it.symbol} className={m.figure}>
              <figcaption>{it.name} <small className={m.muted}>{it.symbol}</small></figcaption>
              {it.pending || !it.months
                ? <p className={m.muted}>Recording its price history in the Data Hub; the chart fills in once it is in.</p>
                : <>
                    <MonthChart it={it} year={year} />
                    <p className={m.seasonNote}>{year} so far <b className={(it.ytd ?? 0) >= 0 ? m.greenText : m.redText}>{pctS(it.ytd)}</b>
                      {' '}· the average year to the same month <b>{pctS(it.avgYtd)}</b></p>
                  </>}
            </figure>
          ))}
        </div>
      </section>
    ))}
    <section>
      <h3 className={m.h3}>Seasonals: sector funds (lowest, average and highest return, and the share of up years, by month)</h3>
      <SectorTable sectors={sectors} />
    </section>
    <p className={m.muted}>Each month&apos;s statistics cover every completed year of the recorded history (the seasonals
      bot&apos;s method): the average return, the band of 2 standard deviations around it, the lowest and highest return
      and the share of years the month closed up (green 60% or more, red 40% or less). {year}&apos;s dots are its
      monthly returns; the open dot is the current month to date. Futures are the front contract, not adjusted for rolls.</p></>
  );
}

function Cycle({ data, assets, seasonals, sectors }: {
  data: NonNullable<MacroData['cycle']>; assets: NonNullable<MacroData['assets']>;
  seasonals: NonNullable<MacroData['seasonals']>; sectors: NonNullable<MacroData['sectors']>;
}) {
  const lines: Line[] = indexed(data.phases.map(p => ({ name: `${p.phase} bench`, points: p.points, units: '' })), 100);
  const rows = data.phases.map((p, i) => ({ ...p, last: lines[i]?.points?.[lines[i].points!.length - 1]?.[1] ?? null,
    m3: p.change13 ?? changeOver(p.points, 13 * WEEK), y1: p.change52 ?? changeOver(p.points, 52 * WEEK) }));
  const leader = rows.filter(r => r.m3 !== null).sort((a, b) => b.m3! - a.m3!)[0];
  const pct = (v: number | null) => (v === null ? '–' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`);
  return (
    <>
    <section>
      <h3 className={m.h3}>Business cycle phase benchmarks, indexed (100 = start of the window)</h3>
      <div className={m.chartRow}>
        <figure className={m.figure}><figcaption>Phase benchmarks, indexed</figcaption><LineChart lines={lines} /></figure>
      <div className={m.tableWrap}><table className={m.table}>
        <thead><tr><th>Phase bench</th><th>Sector funds</th><th>Indexed</th><th>13 weeks</th><th>52 weeks</th></tr></thead>
        <tbody>{rows.map(r => (
          <tr key={r.phase}>
            <td><b>{r.phase}</b>{leader?.phase === r.phase && <span className={m.leader}> leading</span>}</td>
            <td>{r.etfs.join(', ')}{r.missing.length ? <small className={m.redText}> missing {r.missing.join(', ')}</small> : null}</td>
            <td>{r.last === null ? '–' : fmt(r.last, 1)}</td>
            <td className={r.m3 === null ? '' : r.m3 >= 0 ? m.greenText : m.redText}>{pct(r.m3)}</td>
            <td className={r.y1 === null ? '' : r.y1 >= 0 ? m.greenText : m.redText}>{pct(r.y1)}</td>
          </tr>
        ))}</tbody>
      </table></div>
      </div>
      <p className={m.muted}>Each phase bench is a volatility-weighted index of its sector funds (daily returns weighted by
        inverse volatility over the trailing year, reweighted monthly), weekly, rebased to 100 at the start of the window. Phase 1 early
        cycle (consumer discretionary, tech), Phase 2 mid cycle (industrials, materials), Phase 3 late cycle (copper
        miners, commodities, energy), Phase 4 recession (utilities, health care, staples). Leading: the strongest move
        over the last 13 weeks.</p>
    </section>
    {assets.length > 0 && <Assets assets={assets} />}
    {seasonals.length > 0 && <Seasonals groups={seasonals} sectors={sectors} />}
    </>
  );
}

// the cross-asset index under the phase chart: stocks, high yield, commodities and the dollar, rebased to 100
function Assets({ assets }: { assets: NonNullable<MacroData['assets']> }) {
  const lines: Line[] = indexed(assets.map(a => ({ name: a.name, points: a.points, units: '' })), 100);
  const pct = (v: number | null) => (v === null ? '–' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`);
  return (
    <section>
      <h3 className={m.h3}>Cross-asset index: stocks, high yield, commodities, dollar (100 = start of the window)</h3>
      <div className={m.chartRow}>
        <figure className={m.figure}><figcaption>Cross-asset index</figcaption><LineChart lines={lines} /></figure>
      <div className={m.tableWrap}><table className={m.table}>
        <thead><tr><th>Asset</th><th>Fund</th><th>Indexed</th><th>13 weeks</th><th>52 weeks</th></tr></thead>
        <tbody>{assets.map((a, i) => {
          const last = lines[i]?.points?.[lines[i].points!.length - 1]?.[1] ?? null;
          return (
            <tr key={a.symbol}>
              <td><b>{a.name.replace(/ [A-Z]+$/, '')}</b></td><td>{a.symbol}</td>
              <td>{last === null ? '–' : fmt(last, 1)}</td>
              <td className={a.change13 === null ? '' : a.change13 >= 0 ? m.greenText : m.redText}>{pct(a.change13)}</td>
              <td className={a.change52 === null ? '' : a.change52 >= 0 ? m.greenText : m.redText}>{pct(a.change52)}</td>
            </tr>
          );
        })}</tbody>
      </table></div>
      </div>
      <p className={m.muted}>Risk on: stocks and high yield up, the dollar down. Risk off: the dollar up, high yield
        lagging. Commodities lead late in the cycle.</p>
    </section>
  );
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
  // a custom lookback: so many weeks, months or years, sent as a fraction of a year
  const [custom, setCustom] = useState<{ open: boolean; n: number; unit: 'w' | 'm' | 'y' }>({ open: false, n: 6, unit: 'm' });
  const isCustom = !LOOKBACKS.some(([v]) => v === years);
  const applyCustom = (n: number, unit: 'w' | 'm' | 'y') => {
    const k = Math.max(1, Math.min(999, Math.round(n) || 1));
    setCustom({ open: true, n: k, unit });
    setYears(String(+(k * (unit === 'w' ? 7 / 365.25 : unit === 'm' ? 1 / 12 : 1)).toFixed(4)));
  };
  const [nation, setNation] = useState('US');
  const [focus, setFocus] = useState<NewsFocus | null>(null);
  const [nations, setNations] = useState<Nation[]>([{ code: 'US', name: 'United States', region: 'North America' }]);
  // every view, nation and lookback loaded so far stays in memory: switching back shows it at once (and refreshes it
  // quietly); each tab asks only for its own data, and once the open tab is in the other two are fetched ahead
  const [cache, setCache] = useState<Record<string, MacroData>>({});
  const have = useRef(new Set<string>());                      // the keys loaded, for the effect's look-ahead
  const [err, setErr] = useState('');
  const view = tab.toLowerCase();
  const keyOf = (v: string, n: string, y: string) => `${v}|${n}|${y}`;
  const load = useCallback(async (v: string, y: string, n: string, live: () => boolean) => {
    try {
      const r = await fetch(`/api/macro/us?view=${v}&years=${y}&nation=${n}`, { cache: 'no-store' });
      const d = await r.json() as MacroData;
      if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`);
      have.current.add(keyOf(v, n, y));
      setCache(c => ({ ...c, [keyOf(v, n, y)]: d, [`latest|${v}|${n}`]: d }));
      if (!live()) return;
      setErr('');
      if (d.nations?.length) setNations(d.nations);
    } catch (e) { if (live()) setErr((e as Error).message); }
  }, []);
  useEffect(() => {
    let live = true;
    const run = async () => {
      if (!live) return;
      await load(view, years, nation, () => live);
      for (const v of TABS.map(t => t.toLowerCase())) {        // the other tabs, ahead of a click
        if (live && !have.current.has(keyOf(v, nation, years))) await load(v, years, nation, () => live);
      }
    };
    void run();
    const t = setInterval(() => { if (live) void load(view, years, nation, () => live); }, REFRESH_MS);
    return () => { live = false; clearInterval(t); };
  }, [view, years, nation, load]);
  // the open view; while another lookback loads, the same view and nation as last loaded
  const data = cache[keyOf(view, nation, years)] ?? cache[`latest|${view}|${nation}`] ?? null;
  const regions = useMemo(() => [...new Set(nations.map(n => n.region))], [nations]);
  const name = nations.find(n => n.code === nation)?.name ?? nation;
  const shown = data;
  // the Cycle tab's selector: the same nation, every nation but the United States greyed out (no data yet)
  const cycleSelect = (
    <select value={nation} onChange={e => setNation(e.target.value)} aria-label="Nation">
      {regions.map(rg => (
        <optgroup key={rg} label={rg}>
          {nations.filter(n => n.region === rg).map(n => (
            <option key={n.code} value={n.code} disabled={n.code !== 'US'}>{n.name}{n.code !== 'US' ? ' (no cycle data yet)' : ''}</option>
          ))}
        </optgroup>
      ))}
    </select>
  );
  const nationSelect = (
    <select value={nation} onChange={e => setNation(e.target.value)} aria-label="Nation">
      {regions.map(rg => (
        <optgroup key={rg} label={rg}>
          {nations.filter(n => n.region === rg).map(n => (
            <option key={n.code} value={n.code}>{n.name}{n.watch ? ' (monitor only)' : ''}</option>
          ))}
        </optgroup>
      ))}
    </select>
  );
  return (
    <div className={m.root}>
      <div className={m.head}>
        <h2>{nation === 'US' ? 'US' : name} Macro</h2>
        {tab === 'Charts' && <label className={m.pick}><span>Nation</span>{nationSelect}</label>}
        {tab === 'Cycle' && <label className={m.pick}><span>Nation</span>{cycleSelect}</label>}
        <div className={m.tabs} role="tablist">
          {TABS.map(t => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}
        </div>
        <div className={m.tabs} aria-label="Lookback">
          {LOOKBACKS.map(([v, label]) => (
            <button key={v} aria-pressed={years === v} onClick={() => { setYears(v); setCustom(c => ({ ...c, open: false })); }}>{label}</button>
          ))}
          <button aria-pressed={isCustom || custom.open} onClick={() => applyCustom(custom.n, custom.unit)}>Custom</button>
        </div>
        {(custom.open || isCustom) && (
          <span className={m.customLb}>
            <input type="number" min={1} max={999} value={custom.n} aria-label="Lookback length"
              onChange={e => applyCustom(Number(e.target.value), custom.unit)} />
            <select value={custom.unit} aria-label="Lookback unit" onChange={e => applyCustom(custom.n, e.target.value as 'w' | 'm' | 'y')}>
              <option value="w">weeks</option><option value="m">months</option><option value="y">years</option>
            </select>
          </span>
        )}
        <small className={m.muted}>{data?.asof ? `Updated ${new Date(data.asof).toLocaleTimeString()}` : ''}</small>
      </div>
      {err && <p className={m.err}>Couldn’t load the macro data: {err}</p>}
      {!shown ? (!err && <p className={m.muted}>Loading {name}…</p>) : (
        <div className={m.body}>
          {tab === 'Factors' && shown.flags && <Flags data={shown.flags} nation={nation} onPick={setNation}
            news={shown.news?.rows ?? []} onFocus={(code, kinds) => setFocus({ code, kinds, at: Date.now() })} />}
          {tab === 'Factors' && shown.factors && (
            <section><h3 className={`${m.h3} ${m.factorsHead}`}>{nationSelect} factors summary
              {(() => {
                const st = shown.flags?.rows.find(r => r.code === nation)?.status;
                return st ? <span className={`${m.status} ${m.headStatus} ${STATUS_CLASS[st] ?? ''}`} title="The nation's crisis flags status">{st}</span> : null;
              })()}</h3><Factors data={shown.factors} /></section>
          )}
          {tab === 'Factors' && shown.news && <News data={shown.news} nations={nations} onPick={setNation} focus={focus} />}
          {tab === 'Charts' && shown.dashboard && <Charts data={shown.dashboard} />}
          {tab === 'Cycle' && (nation !== 'US'
            ? <p className={m.muted}>Cycle analysis covers the United States for now: pick it above.</p>
            : shown.cycle ? <Cycle data={shown.cycle} assets={shown.assets ?? []} seasonals={shown.seasonals ?? []} sectors={shown.sectors ?? []} /> : <p className={m.muted}>The phase benchmarks are not available yet.</p>)}
        </div>
      )}
      <p className={m.foot}>Sources: FRED, Cboe, Yahoo Finance, BIS, OECD, Eurostat, STOXX, sovereign ratings, GDACS, WHO and
        GDELT, Google News and the Bank of Russia, recorded by the Arcium Data Hub.</p>
    </div>
  );
}
