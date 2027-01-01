'use client';

// The Arcium Engine Funds view: each fund's growth of 100 and its summary statistics from /api/funds, with a Live
// (default) / Simulated toggle; the simulated view is always labelled. Used by the public page (/funds) and the
// Engine Funds window in /hq. Performance only: nothing about how a fund trades.
import { useEffect, useMemo, useRef, useState } from 'react';
import s from './funds.module.css';

type Point = { day: string; value: number };
type Stats = { start: string; end: string; days: number; total_return_pct: number; cagr_pct: number | null;
  sharpe: number | null; max_drawdown_pct: number };
type Bench = { symbol: string; points: Point[]; stats: Stats };
type Curve = { points: Point[]; stats: Stats; benchmark?: Bench | null };
type LiveState = 'live' | 'off' | 'disconnected';
type Fund = { name: string; live_state?: LiveState; live_on?: boolean; oos_start?: string | null; live_day?: Point[] | null;
  live: Curve | null; simulated: Curve | null };
type View = 'live' | 'simulated';
type Rate = '1m' | '5m' | '1h' | '1d' | '1w';

const SIM_LABEL = 'Simulated, not actual trading results';

const LIGHT: Record<LiveState, { cls: string; word: string; title: string }> = {
  live: { cls: s.lightOn, word: 'Live', title: 'Trading live now' },
  off: { cls: s.lightOff, word: 'Live off', title: 'Live trading is off' },
  disconnected: { cls: `${s.lightOff} ${s.lightFlash}`, word: 'Not connected', title: 'Not connected to its trading account' },
};

/** Green while the fund trades live, red while live trading is off, flashing red while not connected to its account. */
function LiveLight({ state }: { state?: LiveState }) {
  const l = LIGHT[state ?? 'disconnected'];
  return <span className={`${s.light} ${l.cls}`} role="status" title={l.title}><i aria-hidden />{l.word}</span>;
}
const prevDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
const pct = (x: number | null) => (x == null ? '—' : `${x > 0 ? '+' : ''}${x.toFixed(1)}%`);
// a point's day: 'YYYY-MM-DD', or 'YYYY-MM-DDTHH:00Z' for a live hourly point (shown with its time, in UTC)
const atOf = (d: string) => (d.length === 10 ? `${d}T00:00:00Z` : d);
const fmtDay = (d: string) => new Date(atOf(d)).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
  ...(d.length > 10 ? { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' } : {}) });

function Chart({ points, simulated, bench, oosStart }: { points: Point[]; simulated: boolean; bench?: Bench | null; oosStart?: string | null }) {
  const W = 720, H = 300, L = 48, R = 58, T = 12, B = 28;
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const { xs, ys, yTicks, xTicks, area, log, bPath, bY, bAt, cut, isPath, oosPath, cutX } = useMemo(() => {
    const t0 = Date.parse(points[0].day), t1 = Date.parse(points[points.length - 1].day);
    const bAt = new Map((bench?.points ?? []).map(p => [p.day, p.value]));
    const vals = [...points.map(p => p.value), ...bAt.values()];
    const lo = Math.min(...vals), hi = Math.max(...vals);
    // long, compounding curves read on a log scale (each doubling the same height); short or flat ones stay linear
    const log = lo > 0 && hi / lo > 3;
    const f = (v: number) => (log ? Math.log10(v) : v);
    const span = f(hi) - f(lo) || 1;
    const y0 = f(lo) - span * 0.05, y1 = f(hi) + span * 0.05;
    const x = (d: string) => L + ((Date.parse(d) - t0) / Math.max(1, t1 - t0)) * (W - L - R);
    const y = (v: number) => T + (1 - (f(v) - y0) / (y1 - y0)) * (H - T - B);
    const xs = points.map(p => x(p.day)), ys = points.map(p => y(p.value));
    // round ticks: 1-2-5 steps on a log scale, a "nice" step on a linear one
    let tv: number[] = [];
    if (log) {
      for (const ms of [[1, 2, 5], [1, 1.5, 2, 3, 5, 7], [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8]]) {
        tv = [];
        for (let e = Math.floor(Math.log10(lo)) - 1; e <= Math.ceil(Math.log10(hi)); e++) for (const m of ms) tv.push(m * 10 ** e);
        tv = tv.filter(v => f(v) >= y0 && f(v) <= y1);
        if (tv.length >= 6) break;
      }
    if (tv.length < 4) { tv = []; for (let e = Math.floor(y0) - 1; e <= Math.ceil(y1); e++) for (const m of [1, 1.5, 2, 3, 4, 5, 7]) tv.push(m * 10 ** e); tv = tv.filter(v => f(v) >= y0 && f(v) <= y1); }
    } else {
      const raw = (y1 - y0) / 6, mag = 10 ** Math.floor(Math.log10(raw));
      const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(st => st >= raw) ?? raw;
      for (let v = Math.ceil(y0 / step) * step; v <= y1; v += step) tv.push(+v.toFixed(6));
    }
    const yTicks = tv.map(v => ({ v, y: y(v) }));
    // time axis: whole years for long curves, months for short ones
    const years = (t1 - t0) / 31_557_600_000;
    const xTicks: { label: string; x: number }[] = [];
    if (years >= 2) {
      const every = Math.max(1, Math.ceil(years / 7));
      const yStart = new Date(t0).getUTCFullYear() + 1, yEnd = new Date(t1).getUTCFullYear();
      for (let yr = yStart; yr <= yEnd; yr++) if ((yr - yStart) % every === 0) xTicks.push({ label: String(yr), x: x(`${yr}-01-01`) });
    } else {
      for (let i = 0; i < 5; i++) {
        const p = points[Math.round((i * (points.length - 1)) / 4)];
        const short = t1 - t0 < 3 * 86_400_000;      // under three days: hours, else months
        xTicks.push({ label: new Date(atOf(p.day)).toLocaleString(undefined, short ? { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' } : { month: 'short', year: '2-digit', timeZone: 'UTC' }), x: x(p.day) });
      }
    }
    const path = xs.map((px, i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${ys[i].toFixed(1)}`).join('');
    const area = `${path}L${xs[xs.length - 1].toFixed(1)},${H - B}L${xs[0].toFixed(1)},${H - B}Z`;
    const bp = (bench?.points ?? []);
    const bPath = bp.map((p, i) => `${i ? 'L' : 'M'}${x(p.day).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
    const bY = bp.length ? y(bp[bp.length - 1].value) : null;
    // the simulated record's in-sample days (its rules were chosen on them) drawn in their own colour, out of sample after
    const cut = oosStart ? points.findIndex(p => p.day.slice(0, 10) >= oosStart) : -1;
    const seg = (a: number, b: number) => xs.slice(a, b).map((px, i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${ys[a + i].toFixed(1)}`).join('');
    const isPath = cut > 0 ? seg(0, cut + 1) : '';
    const oosPath = cut > 0 ? seg(cut, xs.length) : path;
    const cutX = cut > 0 ? xs[cut] : null;
    return { xs, ys, yTicks, xTicks, path, area, log, bPath, bY, bAt, cut, isPath, oosPath, cutX };
  }, [points, bench, oosStart]);

  function move(e: React.PointerEvent<SVGSVGElement>) {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const px = ((e.clientX - box.left) / box.width) * W;
    let best = 0;
    for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - px) < Math.abs(xs[best] - px)) best = i;
    setHover(best);
  }

  const h = hover == null ? null : { p: points[hover], x: xs[hover], y: ys[hover] };
  return (
    <div className={s.chartWrap}>
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className={s.chart} role="img"
        aria-label={`Growth of 100 from ${points[0].day} to ${points[points.length - 1].day}${simulated ? ` (${SIM_LABEL})` : ''}`}
        onPointerMove={move} onPointerLeave={() => setHover(null)}>
        {yTicks.map(tk => (
          <g key={tk.v}>
            <line x1={L} x2={W - R} y1={tk.y} y2={tk.y} className={s.grid} />
            <text x={L - 6} y={tk.y + 4} className={s.tick} textAnchor="end">{tk.v.toLocaleString()}</text>
          </g>
        ))}
        {xTicks.map((tk, i) => <line key={`g${i}`} x1={tk.x} x2={tk.x} y1={T} y2={H - B} className={s.gridV} />)}
        <line x1={L} x2={L} y1={T} y2={H - B} className={s.spine} />
        <line x1={L} x2={W - R} y1={H - B} y2={H - B} className={s.spine} />
        {xTicks.map((tk, i) => (
          <text key={i} x={tk.x} y={H - 8} className={s.tick} textAnchor="middle">{tk.label}</text>
        ))}
        {log && <text x={L + 6} y={T + 10} className={s.tick}>log scale</text>}
        <path d={area} className={s.area} />
        {bPath && <path d={bPath} className={s.benchLine} />}
        {isPath && <path d={isPath} className={s.lineIs} />}
        <path d={oosPath} className={s.line} />
        {cutX != null && <>
          <line x1={cutX} x2={cutX} y1={T} y2={H - B} className={s.splitLine} />
          <text x={cutX - 6} y={T + 10} className={s.splitIs} textAnchor="end">In sample</text>
          <text x={cutX + 6} y={T + 10} className={s.splitOos}>Out of sample</text>
        </>}
        <line x1={L} x2={W - R} y1={ys[ys.length - 1]} y2={ys[ys.length - 1]} className={s.nowLine} />
        <rect x={W - R + 4} y={ys[ys.length - 1] - 10} width={R - 6} height={20} rx={4} className={s.nowTag} />
        {bench && bY != null && Math.abs(bY - ys[ys.length - 1]) > 18 && <>
          <rect x={W - R + 4} y={bY - 10} width={R - 6} height={20} rx={4} className={s.benchTag} />
          <text x={W - R + 4 + (R - 6) / 2} y={bY + 4} textAnchor="middle" className={s.nowText}>
            {bench.points[bench.points.length - 1].value.toLocaleString(undefined, { maximumFractionDigits: bench.points[bench.points.length - 1].value < 200 ? 2 : bench.points[bench.points.length - 1].value < 1000 ? 1 : 0 })}
          </text>
        </>}
        <text x={W - R + 4 + (R - 6) / 2} y={ys[ys.length - 1] + 4} textAnchor="middle" className={s.nowText}>
          {points[points.length - 1].value.toLocaleString(undefined, { maximumFractionDigits: points[points.length - 1].value < 200 ? 2 : points[points.length - 1].value < 1000 ? 1 : 0 })}
        </text>
        {h && (
          <g>
            <line x1={h.x} x2={h.x} y1={T} y2={H - B} className={s.cross} />
            <circle cx={h.x} cy={h.y} r={4.5} className={s.dot} />
          </g>
        )}
      </svg>
      {h && (
        <div className={s.tip} style={{ left: `${(h.x / W) * 100}%`, top: `${(h.y / H) * 100}%` }}>
          <div className={s.tipDay}>{fmtDay(h.p.day)}</div>
          {cut > 0 && hover != null && <div className={hover < cut ? s.tipIs : s.tipOos}>{hover < cut ? 'In sample' : 'Out of sample'}</div>}
          <div className={s.tipVal}>{h.p.value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
          {bench && bAt.get(h.p.day) != null && <div className={s.tipBench}>{bench.symbol} {bAt.get(h.p.day)!.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>}
        </div>
      )}
    </div>
  );
}

function Tiles({ st, label }: { st: Stats; label?: string }) {
  const tiles: [string, string][] = [
    ['Total return', pct(st.total_return_pct)],
    ['Annual return', pct(st.cagr_pct)],
    ['Sharpe ratio', st.sharpe == null ? '—' : st.sharpe.toFixed(2)],
    ['Max drawdown', pct(st.max_drawdown_pct)],
  ];
  return (
    <div className={s.tiles}>
      {label && <div className={s.tilesLabel}>{label}</div>}
      {tiles.map(([k, v]) => (
        <div key={k} className={s.tile}><div className={s.tileK}>{k}</div><div className={s.tileV}>{v}</div></div>
      ))}
    </div>
  );
}

function StatLine({ c, label }: { c: Curve; label: string }) {
  return (
    <div className={s.statBlock}>
      <div className={s.statLabel}>{label}</div>
      <div className={s.fundRowStats}>
        <span><small>Total return</small>{pct(c.stats.total_return_pct)}</span>
        <span><small>Annual return</small>{pct(c.stats.cagr_pct)}</span>
        <span><small>Sharpe ratio</small>{c.stats.sharpe == null ? '—' : c.stats.sharpe.toFixed(2)}</span>
        <span><small>Max drawdown</small>{pct(c.stats.max_drawdown_pct)}</span>
      </div>
    </div>
  );
}

/** The card's small graph: the last 24 hours (100 = the value 24 hours ago), with the change over them. */
function DaySpark({ points, label = 'Live, last 24 hours', what = 'Live value', note }: { points: Point[]; label?: string; what?: string; note?: string }) {
  const W = 240, H = 56, P = 3;
  const vals = points.map(p => p.value);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const mid = (hi + lo) / 2, half = Math.max((hi - lo) / 2, 0.02);   // at least ±0.02%: tiny moves stay small
  lo = mid - half; hi = mid + half;
  const t0 = Date.parse(atOf(points[0].day)), t1 = Math.max(t0 + 1, Date.parse(atOf(points[points.length - 1].day)));
  const x = (d: string) => P + ((Date.parse(atOf(d)) - t0) / (t1 - t0)) * (W - 2 * P);
  const y = (v: number) => P + (1 - (v - lo) / (hi - lo)) * (H - 2 * P);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.day).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  const chg = vals[vals.length - 1] - 100;
  return (
    <div className={s.statBlock}>
      <div className={s.statLabel} title={note}>{label} <span className={s.sparkChg}>{`${chg > 0 ? '+' : ''}${chg.toFixed(2)}%`}</span></div>
      <svg className={s.spark} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
        aria-label={`${what} over the last 24 hours: ${chg > 0 ? 'up' : chg < 0 ? 'down' : 'flat'} ${Math.abs(chg).toFixed(2)}%`}>
        <line x1={P} x2={W - P} y1={y(100)} y2={y(100)} className={s.sparkBase} />
        <path d={d} className={s.sparkLine} />
      </svg>
    </div>
  );
}

/** A fund's card in the list: name, live light, its last 24 hours live, its live results (when it has a live record)
 *  above its simulated. */
function FundRow({ fund, onOpen }: { fund: Fund; onOpen: () => void }) {
  return (
    <button type="button" className={s.fundRow} onClick={onOpen} aria-label={`Open ${fund.name}`}>
      <div className={s.fundRowHead}>
        <b className={s.nameLine}>{fund.name}<LiveLight state={fund.live_state} /></b>
      </div>
      {fund.live_day && fund.live_day.length > 1 && <DaySpark points={fund.live_day} />}
      {fund.live
        ? <StatLine c={fund.live} label={`Live since ${fmtDay(fund.live.stats.start)}`} />
        : <div className={s.statBlock}><div className={s.statLabel}>Live</div><div className={s.muted}>No live record yet.</div></div>}
      {fund.simulated
        ? <StatLine c={fund.simulated} label={SIM_LABEL} />
        : <div className={s.muted}>No simulated record yet.</div>}
      <span className={s.fundRowOpen} aria-hidden>Open →</span>
    </button>
  );
}

/** The Nasdaq card, the first card of the grid (left of the funds, the same size): QQQ's last 24 hours (its daily close
 *  held over forex hours, on the funds' own window) and its stats over the funds' live and simulated windows. */
type Nasdaq = { symbol: string; name: string; live: Stats | null; simulated: Stats | null; day?: Point[] | null };
function NasdaqCard({ n }: { n: Nasdaq }) {
  const line = (st: Stats, label: string) => (
    <div className={s.statBlock}>
      <div className={s.statLabel}>{label}</div>
      <div className={s.fundRowStats}>
        <span><small>Total return</small>{pct(st.total_return_pct)}</span>
        <span><small>Annual return</small>{pct(st.cagr_pct)}</span>
        <span><small>Sharpe ratio</small>{st.sharpe == null ? '—' : st.sharpe.toFixed(2)}</span>
        <span><small>Max drawdown</small>{pct(st.max_drawdown_pct)}</span>
      </div>
    </div>
  );
  if (!n.live && !n.simulated) return null;
  return (
    <section className={s.nasdaqCard} aria-label={`${n.name} stats for comparison`}>
      <div className={s.fundRowHead}>
        <b className={s.nameLine}>{n.name}</b>
        <span className={s.muted}>{n.symbol}, for comparison with the funds</span>
      </div>
      {n.day && n.day.length > 1 && <DaySpark points={n.day} label="Last 24 hours, daily close"
        what={`${n.symbol}'s daily close, held over forex hours,`} note="Each day's close held over the forex trading hours, on the funds' 24 hours" />}
      {n.live && line(n.live, `Live window, since ${fmtDay(n.live.start)}`)}
      {n.simulated && line(n.simulated, `Simulated window, ${fmtDay(n.simulated.start)} to ${fmtDay(n.simulated.end)}`)}
    </section>
  );
}

const RATES: { id: Rate; label: string }[] = [{ id: '1m', label: '1 min' }, { id: '5m', label: '5 min' }, { id: '1h', label: 'Hourly' }, { id: '1d', label: 'Daily' }, { id: '1w', label: 'Weekly' }];
const rateFor = (v: View): Rate => (v === 'live' ? '1m' : '1d');

function FundCard({ fund }: { fund: Fund }) {
  const [view, setView] = useState<View>('live');               // a fund opens on its live performance
  const [rate, setRate] = useState<Rate>(rateFor('live'));
  const [shown, setShown] = useState<{ key: string; fund: Fund } | null>(null);
  const key = `${fund.name}|${rate}`;
  useEffect(() => {                                             // its points at the rate picked (live every 5 minutes)
    let gone = false;
    const load = () => fetch(`/api/funds?fund=${encodeURIComponent(fund.name)}&rate=${rate}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null)).then(d => { if (!gone && d?.funds?.[0]) setShown({ key, fund: d.funds[0] }); }).catch(() => {});
    load();
    const id = setInterval(load, 60_000);
    return () => { gone = true; clearInterval(id); };
  }, [fund.name, rate, key]);
  const f = shown?.key === key ? shown.fund : fund;
  const c = view === 'live' ? f.live : f.simulated;
  const pick = (v: View) => { setView(v); setRate(rateFor(v)); };
  // the simulated record's first out-of-sample day, when it falls inside the record shown
  const oos = f.oos_start ?? fund.oos_start ?? null;
  const split = view === 'simulated' && c && oos && c.points[0].day.slice(0, 10) < oos && oos <= c.points[c.points.length - 1].day.slice(0, 10) ? oos : null;
  // no rate finer than the record's own steps: a simulated record is daily, so it offers Daily and Weekly only
  const daily = view === 'simulated' && !!c && c.points.every(p => p.day.length === 10);
  const rates = daily ? RATES.filter(r => r.id === '1d' || r.id === '1w') : RATES;
  const monthly = useMemo(() => {
    if (!c) return [];
    const last = new Map<string, Point>();
    for (const p of c.points) last.set(p.day.slice(0, 7), p);
    return [...last.values()].reverse();
  }, [c]);
  return (
    <section className={s.fund}>
      <div className={s.fundHead}>
        <h2 className={s.fundName}>{fund.name}</h2>
        <LiveLight state={fund.live_state} />
        <div className={s.toggle} role="group" aria-label="Performance shown">
          <button type="button" aria-pressed={view === 'live'} className={view === 'live' ? s.on : ''} onClick={() => pick('live')}>Live</button>
          <button type="button" aria-pressed={view === 'simulated'} className={view === 'simulated' ? s.on : ''} onClick={() => pick('simulated')}>Simulated</button>
        </div>
      </div>
      {view === 'simulated' && <div className={s.simBanner} role="note">{SIM_LABEL}</div>}
      <div className={s.rateRow}>
        <span className={s.rateCap}>View rate</span>
        <div className={s.toggle} role="group" aria-label="View rate">
          {rates.map(r => <button key={r.id} type="button" aria-pressed={rate === r.id} className={rate === r.id ? s.on : ''} onClick={() => setRate(r.id)}>{r.label}</button>)}
        </div>
        {view === 'live' && (rate === '1m' || rate === '5m') && <span className={s.muted}>updates every minute</span>}
      </div>
      {c ? (
        <>
          <div className={s.sub}>Indexed: 100 = its value on {fmtDay(c.stats.start)} · to {fmtDay(c.stats.end)}{view === 'live' ? ' · live account' : ''}</div>
          {(c.benchmark || split) && (
            <div className={s.legend}>
              {split
                ? <><span title="The days its rules were chosen on"><i className={s.keyIs} />In sample, to {fmtDay(prevDay(split))}</span>
                    <span><i className={s.keyFund} />Out of sample, from {fmtDay(split)}</span></>
                : <span><i className={s.keyFund} />{fund.name}</span>}
              {c.benchmark && <span><i className={s.keyBench} />{c.benchmark.symbol} (Nasdaq-100), same dates</span>}
            </div>
          )}
          <Chart points={c.points} simulated={view === 'simulated'} bench={c.benchmark} oosStart={split} />
          <Tiles st={c.stats} label={c.benchmark ? fund.name : undefined} />
          {c.benchmark && <Tiles st={c.benchmark.stats} label={`${c.benchmark.symbol} (Nasdaq-100), same dates`} />}
          <details className={s.table}>
            <summary>Show as a table (month end)</summary>
            <table>
              <thead><tr><th>Day</th><th>Value</th></tr></thead>
              <tbody>{monthly.map(p => <tr key={p.day}><td>{p.day}</td><td>{p.value.toFixed(2)}</td></tr>)}</tbody>
            </table>
          </details>
        </>
      ) : (
        <p className={s.empty}>{view === 'live'
          ? 'Live trading has not started yet. Its record will appear here from the first trading day.'
          : 'No simulated record yet.'}</p>
      )}
    </section>
  );
}

export default function FundsView() {
  const [funds, setFunds] = useState<Fund[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);      // the fund opened from the list (null: the list)
  const [nasdaq, setNasdaq] = useState<Nasdaq | null>(null);
  useEffect(() => {
    fetch('/api/funds', { cache: 'no-store' }).then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(d => { setFunds(d.funds ?? []); setNasdaq(d.nasdaq ?? null); }).catch(e => setError(String(e.message ?? e)));
  }, []);
  return (
    <div className={s.view}>
      {error && <p className={s.empty} role="alert">Could not load the funds ({error}).</p>}
      {!funds && !error && <p className={s.empty}>Loading…</p>}
      {funds?.length === 0 && <p className={s.empty}>No funds are published yet.</p>}
      {funds && funds.length === 1 && <FundCard fund={funds[0]} />}
      {funds && funds.length > 1 && (() => {
        const f = funds.find(x => x.name === open);
        return f ? (
          <>
            <button type="button" className={s.back} onClick={() => setOpen(null)}>← All funds</button>
            <FundCard key={f.name} fund={f} />
          </>
        ) : (
          <div className={s.fundGrid}>
            {nasdaq && <NasdaqCard n={nasdaq} />}
            {funds.map(x => <FundRow key={x.name} fund={x} onOpen={() => setOpen(x.name)} />)}
          </div>
        );
      })()}
    </div>
  );
}
