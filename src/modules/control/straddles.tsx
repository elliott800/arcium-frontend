'use client';

// Straddle scanner (owner): the scanner's picks from the server's two daily scans (9:45 and 15:00 New York), each
// with the numbers needed to place it and a small price chart. One row of controls sets every chart's interval
// (day / week / month) and date range. Data: /api/admin/straddles and /api/admin/straddles/bars (src/lib/straddles.ts).
import { useMemo, useState } from 'react';
import { Page, useJson, useNow, ago } from '@/ui/kit';
import type { ScanRow, ScanRun } from '@/lib/straddles';
import css from './straddles.module.css';

type Interval = 'D' | 'W' | 'M';
type Unit = 'days' | 'weeks' | 'months';
type Bar = [string, number, number, number, number];               // day, open, high, low, close
type SortKey = 'ev_pct' | 'ev_pct_day' | 'ev_usd_day' | 'ticker';

// ── dates ──
const iso = (d: Date) => d.toISOString().slice(0, 10);
function back(to: Date, n: number, unit: Unit): Date {
  const d = new Date(to);
  if (unit === 'days') d.setUTCDate(d.getUTCDate() - n);
  else if (unit === 'weeks') d.setUTCDate(d.getUTCDate() - 7 * n);
  else d.setUTCMonth(d.getUTCMonth() - n);
  return d;
}
function bucket(day: string, iv: Interval): string {
  if (iv === 'D') return day;
  if (iv === 'M') return day.slice(0, 7) + '-01';
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));       // the week's Monday
  return iso(d);
}
/** Daily bars into week or month bars: first open, highest high, lowest low, last close. */
function resample(bars: Bar[], iv: Interval): Bar[] {
  if (iv === 'D') return bars;
  const out: Bar[] = [];
  for (const [day, o, h, l, c] of bars) {
    const k = bucket(day, iv), last = out[out.length - 1];
    if (last && last[0] === k) { last[2] = Math.max(last[2], h); last[3] = Math.min(last[3], l); last[4] = c; }
    else out.push([k, o, h, l, c]);
  }
  return out;
}

// ── formatting ──
const usd = (v: number | null | undefined, d = 2) => v == null || !Number.isFinite(v) ? '—'
  : v.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (v: number | null | undefined, d = 1) => v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`;
const name = (t: string) => t.replace(/^\^/, '');
const etTime = (t: string) => new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short',
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';
const shortDay = (d: string, iv: Interval) => iv === 'M'
  ? `${new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short' })} '${d.slice(2, 4)}`
  : new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });

export default function StraddleScanner() {
  const now = useNow(60000);
  const [run, setRun] = useState('');
  const [iv, setIv] = useState<Interval>('D');
  const [count, setCount] = useState(3);
  const [unit, setUnit] = useState<Unit>('months');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState<SortKey>('ev_pct');

  const scan = useJson<{ runs: ScanRun[]; run: ScanRun | null; rows: ScanRow[] }>(
    `/api/admin/straddles${run ? `?run=${encodeURIComponent(run)}` : ''}`, 5 * 60000);
  const rows = useMemo(() => {
    const r = [...(scan.data?.rows ?? [])];
    return sort === 'ticker' ? r.sort((a, b) => name(a.ticker).localeCompare(name(b.ticker))) : r.sort((a, b) => b[sort] - a[sort]);
  }, [scan.data, sort]);

  // the range every chart shows
  const end = to ? new Date(to + 'T00:00:00Z') : new Date(now);
  const start = from ? new Date(from + 'T00:00:00Z') : back(end, Math.max(1, count), unit);
  const fetchFrom = bucket(iso(start), iv);
  const tickers = rows.map(r => r.ticker).sort().join(',');
  const bars = useJson<Record<string, Bar[]>>(tickers ? `/api/admin/straddles/bars?tickers=${encodeURIComponent(tickers)}&from=${fetchFrom}` : null);
  const endIso = iso(end);

  const current = scan.data?.run;
  return (
    <Page title="Straddle scanner" intro="The scanner's picks at 9:45 and 15:00 New York time. Owner only.">
      {scan.error && <p className="m-error">{scan.error}</p>}

      <div className={`m-card ${css.controls}`} role="group" aria-label="Scan and chart controls">
        <label className={css.ctl}>Scan
          <select className="m-input" value={current ? new Date(current.run_at).toISOString() : ''} onChange={e => setRun(e.target.value)}>
            {(scan.data?.runs ?? []).map(r => (
              <option key={r.run_at} value={new Date(r.run_at).toISOString()}>
                {etTime(r.run_at)} · {r.session === 'open' ? 'open' : '1h before close'} · {r.n}
              </option>))}
          </select>
        </label>
        <div className={css.ctl}>Interval
          <div className={css.seg} role="radiogroup" aria-label="Bar interval">
            {(['D', 'W', 'M'] as Interval[]).map(k => (
              <button key={k} type="button" role="radio" aria-checked={iv === k} className={iv === k ? css.on : ''}
                onClick={() => setIv(k)}>{k === 'D' ? 'Day' : k === 'W' ? 'Week' : 'Month'}</button>))}
          </div>
        </div>
        <label className={css.ctl}>Show last
          <span className="m-row">
            <input className={`m-input ${css.num}`} type="number" min={1} max={600} value={count} disabled={!!from}
              onChange={e => setCount(Math.max(1, Math.min(600, Number(e.target.value) || 1)))} />
            <select className="m-input" value={unit} disabled={!!from} onChange={e => setUnit(e.target.value as Unit)}>
              <option value="days">days</option><option value="weeks">weeks</option><option value="months">months</option>
            </select>
          </span>
        </label>
        <label className={css.ctl}>From<input className="m-input" type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} /></label>
        <label className={css.ctl}>To<input className="m-input" type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)} /></label>
        {(from || to) && <button type="button" className="m-btn" onClick={() => { setFrom(''); setTo(''); }}>Clear dates</button>}
        <label className={css.ctl}>Sort
          <select className="m-input" value={sort} onChange={e => setSort(e.target.value as SortKey)}>
            <option value="ev_pct">EV</option><option value="ev_pct_day">EV per day (%)</option>
            <option value="ev_usd_day">EV per day ($)</option><option value="ticker">Ticker</option>
          </select>
        </label>
      </div>

      <p className="m-muted">
        {current ? <>Scan of {etTime(current.run_at)} ({ago(current.run_at)}): {rows.length} straddles. </> : scan.data ? 'No scans loaded yet. ' : 'Loading… '}
        Charts: {shortDay(iso(start), 'D')}, {start.getUTCFullYear()} to {shortDay(endIso, 'D')}, {end.getUTCFullYear()}, one bar per {iv === 'D' ? 'day' : iv === 'W' ? 'week' : 'month'}.
        Dashed line: strike. Dotted lines: strike ± limit.
        {bars.error && <span className="m-error"> Bars: {bars.error}</span>}
      </p>

      <div className={css.grid}>
        {rows.map(r => (
          <Card key={r.ticker} row={r} iv={iv} bars={resample((bars.data?.[r.ticker] ?? []).filter(b => b[0] <= endIso), iv)} />
        ))}
      </div>
    </Page>
  );
}

// ── one recommendation ──
function Card({ row: r, bars, iv }: { row: ScanRow; bars: Bar[]; iv: Interval }) {
  return (
    <article className={`m-card ${css.card}`} aria-label={`${name(r.ticker)} straddle`}>
      <header className={css.head}>
        <strong className={css.tic}>{name(r.ticker)}</strong>
        <span className="m-muted">{usd(r.spot)}</span>
        <span className={`m-badge ${r.ev_pct > 0 ? 'good' : 'bad'}`} title="EV return">EV {pct(r.ev_pct)}</span>
      </header>
      <dl className={css.kv}>
        <dt>Expiry</dt><dd>{r.expiry} <span className="m-muted">({r.dte}d)</span></dd>
        <dt>Strike</dt><dd>{r.strike}</dd>
        <dt>Sum ATM (ask)</dt><dd>{usd(r.sum_atm)} <span className="m-muted">· {usd(r.sum_atm * 100, 0)}/contract</span></dd>
        <dt>Limit (sell)</dt><dd>{usd(r.limit_price)}</dd>
        <dt>Expected gain/day</dt><dd>{pct(r.ev_pct_day, 2)} <span className="m-muted">· {usd(r.ev_usd_day)}/contract</span></dd>
      </dl>
      <Chart bars={bars} iv={iv} strike={r.strike} limit={r.limit_price} label={name(r.ticker)} />
    </article>
  );
}

// ── the chart: close line, strike and strike ± limit, hover for a bar's values ──
const W = 320, H = 140, PL = 4, PR = 52, PT = 8, PB = 20;
function Chart({ bars, iv, strike, limit, label }: { bars: Bar[]; iv: Interval; strike: number; limit: number; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  if (bars.length < 2) return <div className={css.empty}>No bars for this range.</div>;
  const lo = Math.min(...bars.map(b => b[3]), strike - limit), hi = Math.max(...bars.map(b => b[2]), strike + limit);
  const pad = (hi - lo) * 0.04 || 1;
  const y = (v: number) => PT + (1 - (v - (lo - pad)) / (hi - lo + 2 * pad)) * (H - PT - PB);
  const x = (i: number) => PL + (i / (bars.length - 1)) * (W - PL - PR);
  const line = bars.map((b, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(b[4]).toFixed(1)}`).join('');
  const refs: [number, string, string][] = [[strike + limit, '+L', css.lim], [strike, 'K', css.strike], [strike - limit, '−L', css.lim]];
  const h = hover != null ? bars[hover] : null;
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(Math.max(0, Math.min(bars.length - 1, Math.round(((px - PL) / (W - PL - PR)) * (bars.length - 1)))));
  };
  return (
    <figure className={css.fig}>
      <svg viewBox={`0 0 ${W} ${H}`} className={css.svg} role="img" onPointerMove={move} onPointerLeave={() => setHover(null)}
        aria-label={`${label}: ${bars.length} ${iv === 'D' ? 'daily' : iv === 'W' ? 'weekly' : 'monthly'} closes from ${bars[0][0]} to ${bars[bars.length - 1][0]}, last ${bars[bars.length - 1][4]}`}>
        {refs.map(([v, t, c]) => (
          <g key={t}>
            <line x1={PL} x2={W - PR} y1={y(v)} y2={y(v)} className={c} />
            <text x={W - PR + 4} y={y(v) + 3.5} className={css.axis}>{t} {v.toFixed(v < 100 ? 2 : 0)}</text>
          </g>))}
        <path d={line} className={css.line} />
        <text x={PL} y={H - 4} className={css.axis}>{shortDay(bars[0][0], iv)}</text>
        <text x={W - PR} y={H - 4} className={css.axis} textAnchor="end">{shortDay(bars[bars.length - 1][0], iv)}</text>
        {h && hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={PT} y2={H - PB} className={css.cross} />
            <circle cx={x(hover)} cy={y(h[4])} r={4} className={css.dot} />
          </g>)}
      </svg>
      <figcaption className={css.tip} aria-live="polite">
        {h ? <>{shortDay(h[0], 'D')} {h[0].slice(0, 4)} · O {h[1].toFixed(2)} H {h[2].toFixed(2)} L {h[3].toFixed(2)} <strong>C {h[4].toFixed(2)}</strong></>
          : <>Last close <strong>{bars[bars.length - 1][4].toFixed(2)}</strong> · hover for a bar</>}
      </figcaption>
    </figure>
  );
}
