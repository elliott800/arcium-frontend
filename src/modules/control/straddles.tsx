'use client';

// Straddle scanner (owner): the scanner's picks from the server's two daily scans (9:45 and 15:00 New York), each
// with the numbers needed to place it and a small price chart. One row of controls sets every chart's interval
// (day / week / month) and date range. Data: /api/admin/straddles and /api/admin/straddles/bars (src/lib/straddles.ts).
// Click to trade: the account bar (Webull PAPER account: cash, market value, equity), the entry size for every click
// (dollars or % of equity), a buy button under each chart and the orders list. A click only writes a request; the
// server's trader bridge places it within about a minute and sets the sell limit once it fills (/api/admin/straddles/trade).
import { useMemo, useState } from 'react';
import { Page, Notice, Table, postJson, useJson, useNow, ago } from '@/ui/kit';
import type { LiveQuote, PaperAccount, PaperPosition, RecalcState, ScanRow, ScanRun, Sizing, StraddleOrder, StraddleQuote, TradeAction, TradeView } from '@/lib/straddles';
import css from './straddles.module.css';

export type Interval = 'D' | 'W' | 'M';
type Unit = 'days' | 'weeks' | 'months';
export type Bar = [string, number, number, number, number];               // day, open, high, low, close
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
export function resample(bars: Bar[], iv: Interval): Bar[] {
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
const qkey = (t: string, e: string, k: number) => `${t}|${e}|${Number(k)}`;
/** Contracts in thousands: 1476 -> "1.5K", 230 -> "0.2K". */
const thou = (v: number | null | undefined) => v == null ? '—' : `${(v / 1000).toFixed(v >= 100000 ? 0 : 1)}K`;
const etTime = (t: string) => new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short',
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';
const shortDay = (d: string, iv: Interval) => iv === 'M'
  ? `${new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short' })} '${d.slice(2, 4)}`
  : new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });

export default function StraddleScanner() {
  const now = useNow(60000);
  // '' = the most recent calculation (the latest scan, or its Recalculate if newer); 'current' = the Recalculate;
  // otherwise a scan's run_at
  const [run, setRun] = useState('');
  const [iv, setIv] = useState<Interval>('D');
  const [count, setCount] = useState(3);
  const [unit, setUnit] = useState<Unit>('months');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState<SortKey>('ev_pct');
  const [show, setShow] = useState<'all' | 'lowgex'>('all');

  const scan = useJson<{ runs: ScanRun[]; run: ScanRun | null; rows: ScanRow[] }>(
    `/api/admin/straddles${run && run !== 'current' ? `?run=${encodeURIComponent(run)}` : ''}`, 5 * 60000);
  // the server's bridge refreshes orders, positions and the account from Webull every ~4 s (Webull's rate limit); the panel follows
  const trade = useJson<TradeView>('/api/admin/straddles/trade', 4000);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const rc = trade.data?.recalc;
  const recalcPending = !!rc?.requested_at && (!rc.done_at || rc.done_at < rc.requested_at);
  const quotes = useMemo(() => {
    const m = new Map<string, StraddleQuote>();
    for (const q of trade.data?.quotes ?? []) m.set(qkey(q.ticker, q.expiry, q.strike), q);
    return m;
  }, [trade.data]);
  const buy = async (r: ScanRow) => {
    const res = await postJson('/api/admin/straddles/trade', { action: 'order', run_at: r.run_at, ticker: r.ticker });
    setMsg(res.ok ? { ok: true, text: `${name(r.ticker)}: buy request queued; the trader sends it within a few seconds.` }
      : { ok: false, text: res.data?.error || 'The request failed.' });
    trade.reload();
  };
  // "Current": the latest scan's straddles at the last Recalculate's live prices, offered once that is newer than the scan
  const latest = scan.data?.runs?.[0] ?? null;
  const currentAt = rc?.done_at && latest && rc.done_at > latest.run_at ? rc.done_at : null;
  const live = !!currentAt && (run === 'current' || (run === '' && !!scan.data?.run && scan.data.run.run_at === latest?.run_at));
  const rows = useMemo(() => {
    let r = [...(scan.data?.rows ?? [])];
    if (live) r = r.map(row => {
      const q = liveFor(quotes, row);
      if (!q) return row;
      const dte = Math.max(0, Math.round((Date.parse(row.expiry + 'T00:00:00Z') - Date.parse(iso(new Date()) + 'T00:00:00Z')) / 864e5));
      return { ...row, sum_atm: q.sum_ask ?? row.sum_atm, spot: q.spot ?? row.spot, dte, ev_pct: q.ev_pct ?? row.ev_pct,
        ev_pct_day: q.ev_pct_day ?? row.ev_pct_day, ev_usd_day: q.ev_usd_day ?? row.ev_usd_day };
    });
    return sort === 'ticker' ? r.sort((a, b) => name(a.ticker).localeCompare(name(b.ticker))) : r.sort((a, b) => b[sort] - a[sort]);
  }, [scan.data, sort, live, quotes]);

  // the range every chart shows
  const end = to ? new Date(to + 'T00:00:00Z') : new Date(now);
  const start = from ? new Date(from + 'T00:00:00Z') : back(end, Math.max(1, count), unit);
  const fetchFrom = bucket(iso(start), iv);
  const tickers = rows.map(r => r.ticker).sort().join(',');
  // the bars reload after each Recalculate (it writes today's Webull candle)
  const barsVersion = rc?.done_at ?? '';
  const bars = useJson<Record<string, Bar[]>>(tickers ? `/api/admin/straddles/bars?tickers=${encodeURIComponent(tickers)}&from=${fetchFrom}&v=${encodeURIComponent(barsVersion)}` : null);
  const endIso = iso(end);

  const current = scan.data?.run;
  const lowgex = rows.filter(r => r.in_zone).length;
  const shown = show === 'lowgex' ? rows.filter(r => r.in_zone) : rows;
  return (
    <Page title="GEX Terminal" intro="The scanner's picks at 9:45 and 15:00 New York time. Owner only.">
      {scan.error && <p className="m-error">{scan.error}</p>}

      <AccountBar account={trade.data?.account ?? null} sizing={trade.data?.sizing ?? null} onSaved={trade.reload}
        recalc={rc ?? null} recalcPending={recalcPending} />
      <div className={`m-card ${css.controls}`} role="group" aria-label="Which straddles to show">
        <div className={css.ctl}>Show
          <div className={`${css.seg} ${css.big}`} role="radiogroup" aria-label="Show all straddles or only low GEX">
            {(['all', 'lowgex'] as const).map(k => (
              <button key={k} type="button" role="radio" aria-checked={show === k} className={show === k ? css.on : ''}
                onClick={() => setShow(k)}>{k === 'all' ? `All (${rows.length})` : `LOWGEX (${lowgex})`}</button>))}
          </div>
        </div>
      </div>
      <Notice msg={msg} />

      <div className={`m-card ${css.controls}`} role="group" aria-label="Scan and chart controls">
        <label className={css.ctl}>Scan
          <select className="m-input" value={live ? 'current' : current ? new Date(current.run_at).toISOString() : ''} onChange={e => setRun(e.target.value)}>
            {currentAt && <option value="current">Current · recalculated {etTime(currentAt)} · live prices</option>}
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
        {live && current && currentAt ? <>Current: the {etTime(current.run_at)} scan&apos;s {rows.length} straddles at live prices from {ago(currentAt)}; EV, gain per day and the buy size use them. </>
          : current ? <>Scan of {etTime(current.run_at)} ({ago(current.run_at)}): {rows.length} straddles. </> : scan.data ? 'No scans loaded yet. ' : 'Loading… '}
        Charts: {shortDay(iso(start), 'D')}, {start.getUTCFullYear()} to {shortDay(endIso, 'D')}, {end.getUTCFullYear()}, one bar per {iv === 'D' ? 'day' : iv === 'W' ? 'week' : 'month'}.
        Candles: green closed up, red closed down. Dashed line: strike. Dotted lines: strike ± limit.
        {bars.error && <span className="m-error"> Bars: {bars.error}</span>}
      </p>

      <div className={css.grid}>
        {shown.map(r => (
          <Card key={r.ticker} row={r} iv={iv} quote={live ? null : liveFor(quotes, r)} liveAt={live ? liveFor(quotes, r)?.quoted_at ?? null : null} depth={quotes.get(qkey(r.ticker, r.expiry, r.strike)) ?? null} bars={resample((bars.data?.[r.ticker] ?? []).filter(b => b[0] <= endIso), iv)}
            sizing={trade.data?.sizing ?? null} equity={trade.data?.account?.equity ?? null} onBuy={buy}
            pending={(trade.data?.orders ?? []).some(o => o.ticker === r.ticker && o.expiry === r.expiry && o.strike === r.strike
              && (o.status === 'requested' || o.status === 'entry_open'))} />
        ))}
      </div>

      <Book orders={trade.data?.orders ?? []} positions={trade.data?.positions ?? []} quotes={quotes}
        live={trade.data?.live ?? []} actions={trade.data?.actions ?? []} onChanged={trade.reload} />
    </Page>
  );
}

/** The card's live quote: only one taken after this scan, without an error. */
function liveFor(quotes: Map<string, StraddleQuote>, r: ScanRow): StraddleQuote | null {
  const q = quotes.get(qkey(r.ticker, r.expiry, r.strike));
  return q && !q.error && (q.sum_ask ?? 0) > 0 && q.quoted_at > r.run_at ? q : null;
}

// ── one recommendation ──
function Card({ row: r, quote: q, liveAt, depth, bars, iv, sizing, equity, onBuy, pending }: {
  row: ScanRow; quote: StraddleQuote | null; liveAt: string | null; depth: StraddleQuote | null; bars: Bar[]; iv: Interval; sizing: Sizing | null; equity: number | null;
  onBuy: (r: ScanRow) => void; pending: boolean;
}) {
  return (
    <article className={`m-card ${css.card}${r.in_zone ? ` ${css.flag}` : ''}`}
      aria-label={`${name(r.ticker)} straddle${r.in_zone ? ', in a low GEX zone' : ''}`}>
      <header className={css.head}>
        <strong className={css.tic}>{name(r.ticker)}</strong>
        <span className="m-muted">{usd(r.spot)}</span>
        {liveAt && <span className="m-badge" title="Prices from the last Recalculate">live {ago(liveAt)}</span>}
        <span className={`m-badge ${r.ev_pct > 0 ? 'good' : 'bad'}`} title="EV return">EV {pct(r.ev_pct)}</span>
      </header>
      <dl className={css.kv}>
        <dt>Expiry</dt><dd>{r.expiry} <span className="m-muted">({r.dte}d)</span></dd>
        <dt>Strike</dt><dd>{r.strike}</dd>
        {r.zone_lo != null && r.zone_hi != null && <><dt>GEX zone</dt><dd><span className="m-badge good">LOW GEX</span> {usd(r.zone_lo)} – {usd(r.zone_hi)}<span className="m-muted" title="Density: count / total count of the lookback's opens, highs, lows and closes">{r.zone_density != null && <> · bin {(r.zone_density * 100).toFixed(1)}%</>}{r.zone_share != null && <> · zone {(r.zone_share * 100).toFixed(1)}%</>}</span></dd></>}
        <dt>Entry</dt><dd>{usd(r.sum_atm)} <span className="m-muted" title="The smaller of the call's and the put's open interest and volume, in thousands of contracts">
          · OI {thou(depth?.min_oi)} · Vol {thou(depth?.min_vol)}</span></dd>
        <dt>Exit</dt><dd>{usd(r.limit_price)}</dd>
        <dt>Expected gain/day</dt><dd>{pct(r.ev_pct_day, 2)} <span className="m-muted">· {usd(r.ev_usd_day)}/contract</span></dd>
      </dl>
      {q && (
        <dl className={`${css.kv} ${css.live}`} aria-label="Live, from the last Recalculate">
          <dt>Now (ask · bid)</dt><dd><strong>{usd(q.sum_ask)}</strong> · {usd(q.sum_bid)} <span className="m-muted">({ago(q.quoted_at)})</span></dd>
          <dt>EV now</dt><dd>{pct(q.ev_pct)} <span className="m-muted">· {pct(q.ev_pct_day, 2)}/day · {usd(q.ev_usd_day)}/contract/day</span></dd>
          {q.spot != null && <><dt>Spot now</dt><dd>{usd(q.spot)}</dd></>}
        </dl>)}
      <Chart bars={bars} iv={iv} strike={r.strike} limit={r.limit_price} label={name(r.ticker)}
        zone={r.zone_lo != null && r.zone_hi != null ? [r.zone_lo, r.zone_hi] : undefined} />
      <TradeButton row={r} price={q?.sum_ask ?? r.sum_atm} live={!!q || !!liveAt} sizing={sizing} equity={equity} onBuy={onBuy} pending={pending} />
    </article>
  );
}

// ── the chart: OHLC candles or a close line (toggle, top left), strike and strike ± limit, hover for a bar ──
const W = 320, H = 164, PL = 4, PR = 52, PT = 28, PB = 20;     // PT leaves the top strip for the toggle
type Kind = 'candles' | 'line';
/** refs: the reference lines (value, label); the default is strike, strike + limit and strike - limit. */
export function Chart({ bars, iv, strike, limit, label, refs: lines, zone }: {
  bars: Bar[]; iv: Interval; strike: number; limit: number; label: string; refs?: [number, string][]; zone?: [number, number];
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [kind, setKind] = useState<Kind>('candles');
  if (bars.length < 2) return <div className={css.empty}>No bars for this range.</div>;
  const refs: [number, string, string][] = lines ? lines.map(([v, t]) => [v, t, css.strike])
    : [[strike + limit, '+L', css.lim], [strike, 'K', css.strike], [strike - limit, '−L', css.lim]];
  const lo = Math.min(...bars.map(b => b[3]), ...refs.map(r => r[0])), hi = Math.max(...bars.map(b => b[2]), ...refs.map(r => r[0]));
  const pad = (hi - lo) * 0.04 || 1;
  const y = (v: number) => PT + (1 - (v - (lo - pad)) / (hi - lo + 2 * pad)) * (H - PT - PB);
  // one slot per bar; the candle body takes ~65% of it, at least a hairline
  const slot = (W - PL - PR) / bars.length;
  const x = (i: number) => PL + (i + 0.5) * slot;
  const bw = Math.max(0.8, Math.min(9, slot * 0.65));
  const line = bars.map((b, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(b[4]).toFixed(1)}`).join('');
  const next: Kind = kind === 'candles' ? 'line' : 'candles';
  const h = hover != null ? bars[hover] : null;
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(Math.max(0, Math.min(bars.length - 1, Math.floor((px - PL) / slot))));
  };
  return (
    <figure className={css.fig}>
      <button type="button" className={css.kindBtn} onClick={() => setKind(next)}
        aria-label={`Show a ${next === 'line' ? 'line chart' : 'candle chart'}`} title={next === 'line' ? 'Line chart' : 'Candles'}>
        {next === 'line'
          ? <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1 12 L5 7 L9 9 L15 3" /></svg>
          : <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1 V15 M12 3 V13" /><rect x="2" y="4" width="4" height="7" /><rect x="10" y="6" width="4" height="4" /></svg>}
      </button>
      <svg viewBox={`0 0 ${W} ${H}`} className={css.svg} role="img" onPointerMove={move} onPointerLeave={() => setHover(null)}
        aria-label={`${label}: ${bars.length} ${iv === 'D' ? 'daily' : iv === 'W' ? 'weekly' : 'monthly'} ${kind === 'candles' ? 'candles' : 'closes'} from ${bars[0][0]} to ${bars[bars.length - 1][0]}, last ${bars[bars.length - 1][4]}`}>
        {zone && <rect x={PL} width={W - PL - PR} y={y(zone[1])} height={Math.max(1, y(zone[0]) - y(zone[1]))} className={css.zone}><title>GEX zone</title></rect>}
        {refs.map(([v, t, c]) => (
          <g key={t}>
            <line x1={PL} x2={W - PR} y1={y(v)} y2={y(v)} className={c} />
            <text x={W - PR + 4} y={y(v) + 3.5} className={css.axis}>{t} {v.toFixed(v < 100 ? 2 : 0)}</text>
          </g>))}
        {hover != null && <rect x={x(hover) - slot / 2} y={PT} width={slot} height={H - PT - PB} className={css.hoverBand} />}
        {kind === 'line' && <path d={line} className={css.line} />}
        {kind === 'line' && h && hover != null && <circle cx={x(hover)} cy={y(h[4])} r={3.5} className={css.dot} />}
        {kind === 'candles' && bars.map(([d, o, hi, l, c], i) => {
          const up = c >= o, top = y(Math.max(o, c)), bot = y(Math.min(o, c));
          return (
            <g key={d} className={up ? css.candleUp : css.candleDown}>
              <line x1={x(i)} x2={x(i)} y1={y(hi)} y2={y(l)} className={css.wick} />
              <rect x={x(i) - bw / 2} y={top} width={bw} height={Math.max(1, bot - top)} className={css.body} />
            </g>);
        })}
        <text x={PL} y={H - 4} className={css.axis}>{shortDay(bars[0][0], iv)}</text>
        <text x={W - PR} y={H - 4} className={css.axis} textAnchor="end">{shortDay(bars[bars.length - 1][0], iv)}</text>
      </svg>
      <figcaption className={css.tip} aria-live="polite">
        {h ? <>{shortDay(h[0], 'D')} {h[0].slice(0, 4)} · O {h[1].toFixed(2)} H {h[2].toFixed(2)} L {h[3].toFixed(2)} <strong>C {h[4].toFixed(2)}</strong>
              {' '}<span className={h[4] >= h[1] ? css.up : css.down}>{pct((h[4] / h[1] - 1) * 100, 2)}</span></>
          : <>Last close <strong>{bars[bars.length - 1][4].toFixed(2)}</strong> · hover for a bar</>}
      </figcaption>
    </figure>
  );
}

// ── click to trade ──
/** Contracts one click buys at this price: the size (dollars, or % of equity) over one contract's cost. */
function contractsFor(price: number, sizing: Sizing | null, equity: number | null): number {
  if (!sizing || !(price > 0)) return 0;
  const amount = sizing.mode === 'usd' ? sizing.value : (equity ?? 0) * sizing.value / 100;
  return Math.max(0, Math.floor(amount / (price * 100)));
}

function TradeButton({ row: r, price, live, sizing, equity, onBuy, pending }: {
  row: ScanRow; price: number; live: boolean; sizing: Sizing | null; equity: number | null; onBuy: (r: ScanRow) => void; pending: boolean;
}) {
  const [arm, setArm] = useState(false);
  const qty = contractsFor(price, sizing, equity);
  if (r.ticker.startsWith('^')) return <p className={css.tradeNote}>Index options (VIX) aren&apos;t traded from here.</p>;
  if (pending) return <p className={css.tradeNote}>An entry for this straddle is waiting; see Orders below.</p>;
  if (qty < 1) return <p className={css.tradeNote}>The entry size is below one contract ({usd(price * 100, 0)}).</p>;
  const cost = usd(qty * price * 100, 0);
  const label = `GEX · ${qty} contract${qty > 1 ? 's' : ''} · ≈ ${cost}`;
  return (
    <div className={css.trade}>
      {!arm
        ? <button type="button" className="m-btn primary" onClick={() => setArm(true)}
            aria-label={`Buy ${qty} ${name(r.ticker)} straddle${qty > 1 ? 's' : ''} for about ${cost}`}>{label}</button>
        : <>
            <button type="button" className="m-btn primary" onClick={() => { setArm(false); onBuy(r); }}>Confirm {label}</button>
            <button type="button" className="m-btn" onClick={() => setArm(false)}>Cancel</button>
          </>}
      <span className="m-muted">buy @ {usd(price)} ({live ? 'live ask' : 'scan price'}) · then sell at {usd(r.limit_price)} (GTC)</span>
    </div>
  );
}

function AccountBar({ account: a, sizing, onSaved, recalc, recalcPending }: {
  account: PaperAccount | null; sizing: Sizing | null; onSaved: () => void; recalc: RecalcState | null; recalcPending: boolean;
}) {
  const [rcMsg, setRcMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const recalculate = async () => {
    const r = await postJson('/api/admin/straddles/trade', { action: 'recalc' });
    setRcMsg(r.ok ? null : { ok: false, text: r.data?.error || 'The request failed.' });
    onSaved();
  };
  const [mode, setMode] = useState<Sizing['mode'] | null>(null);
  const [value, setValue] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const m = mode ?? sizing?.mode ?? 'usd';
  // the limits: 1-100 % of equity, or $1 up to the whole cash balance
  const cash = Math.floor(a?.cash ?? 0);
  const max = m === 'pct' ? 100 : Math.max(1, cash);
  const clamp = (n: number) => Math.max(1, Math.min(max, Math.round(n)));
  const saved = sizing && sizing.mode === m ? sizing.value : m === 'pct' ? 1 : 1000;
  const v = value !== '' ? value : String(clamp(saved));
  const n = Number(v);
  const valid = Number.isFinite(n) && n >= 1 && n <= max;
  const dollars = m === 'pct' ? (a?.equity ?? 0) * n / 100 : n;
  const pick = (k: Sizing['mode']) => { setMode(k); setValue(''); setMsg(null); };
  const save = async () => {
    if (!valid) return;
    const r = await postJson('/api/admin/straddles/trade', { action: 'sizing', mode: m, value: n });
    setMsg(r.ok ? { ok: true, text: 'Entry size saved.' } : { ok: false, text: r.data?.error || 'Not saved.' });
    if (r.ok) { setMode(null); setValue(''); onSaved(); }
  };
  return (
    <div className={`m-card ${css.account}`} role="group" aria-label="Paper account and entry size">
      <div className={css.stat}><span>Cash</span><strong>{usd(a?.cash)}</strong></div>
      <div className={css.stat}><span>Market value</span><strong>{usd(a?.market_value)}</strong></div>
      <div className={css.stat}><span>Equity</span><strong>{usd(a?.equity)}</strong></div>
      <div className={css.stat}><span>Unrealized P&amp;L</span><strong>{usd(a?.unrealized_pl)}</strong></div>
      <div className={css.recalc}>
        <button type="button" className={`m-btn primary ${css.save}`} onClick={recalculate} disabled={recalcPending}
          aria-describedby="straddle-recalc-state">{recalcPending ? 'Recalculating…' : 'Recalculate'}</button>
        <span id="straddle-recalc-state" aria-live="polite">
          {recalcPending ? 'getting live option quotes (up to a minute)'
            : recalc?.done_at ? <>live prices {ago(recalc.done_at)}{recalc.n != null ? ` · ${recalc.n} straddles` : ''}{recalc.error ? ` · ${recalc.error}` : ''}</>
            : 'cards show the scan prices'}
        </span>
        <Notice msg={rcMsg} />
      </div>
      <p className={css.acctNote}>
        Webull paper{a?.account_class ? ` · ${a.account_class.replace(/_/g, ' ').toLowerCase()}` : ''} · {a ? `updated ${ago(a.updated_at)}` : 'no snapshot yet'}
        {' '}· orders go to the broker within a few seconds of your click
        {a?.error && <span className="m-error"> · {a.error}</span>}
      </p>
      <div className={css.size} role="group" aria-label="Entry size per click">
        <div className={css.sizeHead}>
          <span>Entry size per click</span>
          <div className={`${css.seg} ${css.big}`} role="radiogroup" aria-label="Size in">
            <button type="button" role="radio" aria-checked={m === 'usd'} className={m === 'usd' ? css.on : ''} onClick={() => pick('usd')}>$</button>
            <button type="button" role="radio" aria-checked={m === 'pct'} className={m === 'pct' ? css.on : ''} onClick={() => pick('pct')}>%</button>
          </div>
        </div>
        <div className={css.sizeRow}>
          <input className={css.range} type="range" min={1} max={max} step={1} value={valid ? n : clamp(n || 1)}
            onChange={e => setValue(e.target.value)} aria-label={m === 'pct' ? 'Percent of equity (slider)' : 'Dollars per trade (slider)'} />
          <label className={css.sizeIn}>
            {m === 'usd' && <span aria-hidden>$</span>}
            <input type="number" min={1} max={max} step={1} value={v} onChange={e => setValue(e.target.value)}
              onBlur={() => { if (v !== '' && !valid) setValue(String(clamp(n || 1))); }}
              aria-label={m === 'pct' ? 'Percent of equity' : 'Dollars per trade'} aria-invalid={!valid} />
            {m === 'pct' && <span aria-hidden>%</span>}
          </label>
        </div>
        <div className={css.sizeFoot}>
          <span>{m === 'pct'
            ? <>≈ {usd(dollars, 0)} of {usd(a?.equity, 0)} equity · range 1–100%</>
            : <>range $1 – {usd(cash, 0)} (cash)</>}</span>
          <button type="button" className={`m-btn primary ${css.save}`} onClick={save} disabled={!valid}>Save</button>
        </div>
        <Notice msg={msg} />
      </div>
    </div>
  );
}

const STATUS: Record<string, [string, string]> = {
  requested: ['queued', 'warn'], entry_open: ['entry working', 'warn'], exit_open: ['holding · sell limit set', 'good'],
  closed: ['closed', 'good'], entry_cancelled: ['entry cancelled', ''], exit_cancelled: ['exit cancelled', 'bad'],
  failed: ['failed', 'bad'], withdrawn: ['withdrawn', ''],
};

/** What a row is worth now: held straddles at the live bid (what selling would get), waiting entries at the live ask. */
function nowValue(o: StraddleOrder, quotes: Map<string, StraddleQuote>): { now: number | null; pl: number | null } {
  const q = quotes.get(qkey(o.ticker, o.expiry, o.strike));
  if (!q || q.error) return { now: null, pl: null };
  if (o.status === 'exit_open') {
    const pl = q.sum_bid != null && o.entry_fill != null && o.qty ? (q.sum_bid - o.entry_fill) * 100 * o.qty : null;
    return { now: q.sum_bid, pl };
  }
  return { now: o.status === 'requested' || o.status === 'entry_open' ? q.sum_ask : null, pl: null };
}

/** Orders and Positions, two tabs in one panel. Live bid / mid / ask (Webull) beside open orders and held straddles;
 *  Exit sells a straddle position at the bid (GTC); Modify gives an open order a new limit. */
function Book({ orders, positions, quotes, live, actions, onChanged }: {
  orders: StraddleOrder[]; positions: PaperPosition[]; quotes: Map<string, StraddleQuote>; live: LiveQuote[];
  actions: TradeAction[]; onChanged: () => void;
}) {
  const [tab, setTab] = useState<'orders' | 'positions'>('orders');
  const liveMap = useMemo(() => new Map(live.map(q => [qkey(q.ticker, q.expiry, q.strike), q])), [live]);
  const tabs: ['orders' | 'positions', string][] = [['orders', `Orders (${orders.length})`], ['positions', `Positions (${positions.length})`]];
  const delay = live.find(q => q.delay_min)?.delay_min;
  return (
    <section className={`m-card ${css.book}`} aria-label="Webull paper orders and positions">
      <div className={`${css.seg} ${css.big} ${css.tabs}`} role="tablist" aria-label="Orders or positions">
        {tabs.map(([k, label]) => (
          <button key={k} type="button" role="tab" id={`straddle-tab-${k}`} aria-selected={tab === k} aria-controls={`straddle-pane-${k}`}
            className={tab === k ? css.on : ''} onClick={() => setTab(k)}>{label}</button>))}
      </div>
      <div role="tabpanel" id={`straddle-pane-${tab}`} aria-labelledby={`straddle-tab-${tab}`}>
        {tab === 'orders'
          ? <Orders orders={orders} quotes={quotes} live={liveMap} actions={actions} onChanged={onChanged} />
          : <Positions positions={positions} live={liveMap} actions={actions} onChanged={onChanged} />}
      </div>
      {live.length > 0 && <p className={css.bookNote + ' m-muted'}>Bid · mid · ask: the straddle (call + put) from Webull
        {delay ? `, ${delay} min delayed` : ''}, refreshed every few seconds.</p>}
    </section>
  );
}

/** The straddle's live bid · mid · ask; with onPick each one is a button that sets the price. */
function BidMidAsk({ q, onPick, picked }: { q: LiveQuote | undefined; onPick?: (v: number) => void; picked?: number | null }) {
  if (!q) return <span className="m-muted">—</span>;
  const parts: [string, number | null][] = [['bid', q.bid], ['mid', q.mid], ['ask', q.ask]];
  return (
    <span className={css.bma}>
      {parts.map(([k, v]) => onPick && v != null && v > 0
        ? <button key={k} type="button" className={`${css.bmaBtn} ${picked != null && Math.abs(picked - round2(v)) < 0.005 ? css.on : ''}`}
            onClick={() => onPick(round2(v))} title={`Use the ${k}`}><small>{k}</small> {usd(v)}</button>
        : <span key={k}><small>{k}</small> {usd(v)}</span>)}
    </span>
  );
}
const round2 = (v: number) => Math.round(v * 100) / 100;

/** The latest Modify / Exit for a row, as a short status line. */
function ActionNote({ a }: { a: TradeAction | undefined }) {
  if (!a) return null;
  const busy = a.status === 'requested' || a.status === 'sent';
  return <span className={`m-badge ${busy ? 'warn' : a.status === 'done' ? 'good' : 'bad'} ${css.actNote}`}>
    {busy ? `${a.kind === 'exit' ? 'exit' : a.kind === 'cancel' ? 'cancel' : 'change'} on its way…` : a.note ?? a.status}</span>;
}
const latestBy = (actions: TradeAction[], f: (a: TradeAction) => boolean) => actions.find(f);   // actions come newest first

function Positions({ positions, live, actions, onChanged }: {
  positions: PaperPosition[]; live: Map<string, LiveQuote>; actions: TradeAction[]; onChanged: () => void;
}) {
  const [confirm, setConfirm] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!positions.length) return <p className="m-muted">No positions in the paper account.</p>;
  const tot = (k: 'market_value' | 'upl' | 'day_pl') => positions.reduce((s, p) => s + (p[k] ?? 0), 0);
  const signed = (v: number | null, d = 0) => v == null ? '—'
    : <span className={v >= 0 ? css.up : css.down}>{v >= 0 ? '+' : ''}{usd(v, d)}</span>;
  const lq = (p: PaperPosition) => p.expiry && p.strike != null ? live.get(qkey(p.symbol, p.expiry, p.strike)) : undefined;
  const exit = async (p: PaperPosition) => {
    setConfirm(null);
    const r = await postJson('/api/admin/straddles/trade', { action: 'exit', position_id: p.position_id });
    setMsg(r.ok ? { ok: true, text: `${p.symbol}: exit sent; it sells at the bid and stays working GTC until it fills.` }
      : { ok: false, text: r.data?.error || 'The exit failed.' });
    onChanged();
  };
  return (
    <>
      <p className={css.bookNote}>
        Market value <strong>{usd(tot('market_value'), 0)}</strong> · unrealized P&amp;L {signed(tot('upl'))} · today {signed(tot('day_pl'))}
        {' '}· from Webull {ago(positions[0].updated_at)}
      </p>
      <Notice msg={msg} />
      <Table rows={positions} rowKey={p => p.position_id} columns={[
        { key: 'symbol', label: 'Position', render: p => <strong>{p.symbol} {p.strike ?? ''} {p.expiry ?? ''}</strong> },
        { key: 'exit', label: 'Exit', render: p => {
          if (p.strategy !== 'STRADDLE') return <span className="m-muted">—</span>;
          const a = latestBy(actions, x => x.kind === 'exit' && x.position_id === p.position_id);
          const busy = a && (a.status === 'requested' || a.status === 'sent');
          const bid = lq(p)?.bid;
          if (confirm === p.position_id) return (
            <span className={css.confirm}>
              Sell {p.qty} @ {bid ? usd(bid) : 'the bid'} GTC?
              <button type="button" className="m-btn primary" onClick={() => exit(p)}>Confirm</button>
              <button type="button" className="m-btn" onClick={() => setConfirm(null)}>Cancel</button>
            </span>);
          return (
            <span className={css.confirm}>
              <button type="button" className={`m-btn ${css.exitBtn}`} disabled={!!busy} onClick={() => { setMsg(null); setConfirm(p.position_id); }}
                title="Sell the whole position at the live bid (sum of both legs), as a GTC limit">
                Exit @ {bid ? usd(bid) : 'bid'}</button>
              <ActionNote a={a} />
            </span>);
        } },
        { key: 'bma', label: 'Bid · Mid · Ask', render: p => <BidMidAsk q={lq(p)} /> },
        { key: 'strategy', label: 'Type', render: p => p.strategy.toLowerCase() },
        { key: 'qty', label: 'Qty', numeric: true },
        { key: 'cost_price', label: 'Cost', numeric: true, render: p => usd(p.cost_price) },
        { key: 'last_price', label: 'Last', numeric: true, render: p => usd(p.last_price) },
        { key: 'market_value', label: 'Market value', numeric: true, render: p => usd(p.market_value, 0) },
        { key: 'upl', label: 'Unrealized P&L', numeric: true, render: p => signed(p.upl) },
        { key: 'upl_rate', label: '%', numeric: true, render: p => pct(p.upl_rate == null ? null : p.upl_rate * 100) },
        { key: 'day_pl', label: 'Today', numeric: true, render: p => signed(p.day_pl) },
        { key: 'legs', label: 'Legs (last)', render: p => <span className="m-muted">{p.legs}</span> },
      ]} />
    </>
  );
}

const OPEN_ORDER = (o: StraddleOrder) => o.status === 'entry_open' || o.status === 'exit_open';

function Orders({ orders, quotes, live, actions, onChanged }: {
  orders: StraddleOrder[]; quotes: Map<string, StraddleQuote>; live: Map<string, LiveQuote>; actions: TradeAction[]; onChanged: () => void;
}) {
  const [editing, setEditing] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!orders.length) return <><Notice msg={msg} /><p className="m-muted">No orders on the panel.</p></>;
  const withdraw = async (id: number) => { await postJson('/api/admin/straddles/trade', { action: 'withdraw', id }); onChanged(); };
  // Clear: a finished order leaves the panel at once; an open one is cancelled at Webull first (the bridge, within seconds)
  const said = (d: { cleared?: number; cancelling?: number; skipped?: number }) => [
    d.cleared ? `${d.cleared} cleared` : '', d.cancelling ? `${d.cancelling} cancelling at Webull, cleared once confirmed` : '',
    d.skipped ? `${d.skipped} skipped (a change already on its way)` : ''].filter(Boolean).join(' · ') || 'Nothing to clear.';
  const clearOne = async (o: StraddleOrder) => {
    if (OPEN_ORDER(o) && !window.confirm(`Cancel the ${o.status === 'exit_open' ? 'sell' : 'buy'} order for ${name(o.ticker)} ${o.strike} ${o.expiry} at Webull and clear it?`
      + (o.status === 'exit_open' ? '\n\nThe contracts stay held; exit them from Positions.' : ''))) return;
    const r = await postJson('/api/admin/straddles/trade', { action: 'clear', id: o.id });
    setMsg(r.ok ? { ok: true, text: said(r.data) } : { ok: false, text: r.data?.error || 'Not cleared.' });
    onChanged();
  };
  const open = orders.filter(OPEN_ORDER).length;
  const clearAll = async () => {
    if (!window.confirm(`Clear all ${orders.length} orders from the panel?` + (open ? `\n\n${open} still open at Webull will be cancelled there first.` : ''))) return;
    const r = await postJson('/api/admin/straddles/trade', { action: 'clear_all' });
    setMsg(r.ok ? { ok: true, text: said(r.data) } : { ok: false, text: r.data?.error || 'Not cleared.' });
    onChanged();
  };
  const lq = (o: StraddleOrder) => live.get(qkey(o.ticker, o.expiry, o.strike));
  const edited = orders.find(o => o.id === editing && OPEN_ORDER(o));
  return (
    <>
      <div className={css.bookBar}>
        <Notice msg={msg} />
        <button type="button" className="m-btn danger" onClick={clearAll}
          title="Take every order off the panel; open ones are cancelled at Webull first">Clear all</button>
      </div>
      {edited && <ModifyOrder key={edited.id} order={edited} q={lq(edited)}
        action={latestBy(actions, a => a.kind === 'modify' && a.order_id === edited.id)}
        onClose={() => setEditing(null)} onChanged={onChanged} />}
      <Table rows={orders} rowKey={o => String(o.id)} columns={[
        { key: 'created_at', label: 'Placed', render: o => ago(o.created_at) },
        { key: 'ticker', label: 'Straddle', render: o => <strong>{name(o.ticker)} {o.strike} {o.expiry}</strong> },
        { key: 'status', label: 'Status', render: o => { const [t, c] = STATUS[o.status] ?? [o.status, '']; return <span className={`m-badge ${c}`}>{t}</span>; } },
        { key: 'id', label: '', render: o => o.status === 'requested'
          ? <button type="button" className="m-btn" onClick={() => withdraw(o.id)}>Withdraw</button>
          : OPEN_ORDER(o)
            ? <span className={css.confirm}>
                <button type="button" className={`m-btn ${editing === o.id ? 'primary' : ''}`} aria-expanded={editing === o.id}
                  onClick={() => setEditing(editing === o.id ? null : o.id)}>Modify</button>
                <ActionNote a={latestBy(actions, a => a.kind === 'modify' && a.order_id === o.id)} />
              </span>
            : null },
        { key: 'bma', label: 'Bid · Mid · Ask', render: o => OPEN_ORDER(o) || o.status === 'requested' ? <BidMidAsk q={lq(o)} /> : <span className="m-muted">—</span> },
        { key: 'qty', label: 'Qty', numeric: true, render: o => o.qty ?? '—' },
        { key: 'entry_price', label: 'Entry limit', numeric: true, render: o => usd(o.entry_price ?? o.shown_price) },
        { key: 'entry_fill', label: 'Filled', numeric: true, render: o => usd(o.entry_fill) },
        { key: 'now', label: 'Now', numeric: true, value: o => nowValue(o, quotes).now, render: o => usd(nowValue(o, quotes).now) },
        { key: 'pl', label: 'P&L now', numeric: true, value: o => nowValue(o, quotes).pl, render: o => {
          const pl = nowValue(o, quotes).pl;
          return pl == null ? '—' : <span className={pl >= 0 ? css.up : css.down}>{pl >= 0 ? '+' : ''}{usd(pl, 0)}</span>; } },
        { key: 'exit_limit', label: 'Sell limit', numeric: true, render: o => usd(o.exit_limit) },
        { key: 'exit_fill', label: 'Sold', numeric: true, render: o => usd(o.exit_fill) },
        { key: 'note', label: 'Note', render: o => <span className="m-muted">{o.note ?? ''}</span> },
        { key: 'clear', label: '', render: o => {
          const pending = latestBy(actions, a => a.kind === 'cancel' && a.order_id === o.id);
          const busy = pending?.status === 'requested' || pending?.status === 'sent';
          return <span className={css.confirm}>
            <button type="button" className="fx-x" aria-label={`Clear ${name(o.ticker)} ${o.strike} ${o.expiry}`} disabled={busy}
              title={busy ? 'The cancel is on its way to Webull' : OPEN_ORDER(o) ? 'Cancel at Webull and clear' : 'Clear from the panel'}
              onClick={() => clearOne(o)}>×</button>
            <ActionNote a={pending} />
          </span>; } },
      ]} />
    </>
  );
}

/** Modify an open order: the live bid / mid / ask (click one to use it) and a price box. */
function ModifyOrder({ order: o, q, action, onClose, onChanged }: {
  order: StraddleOrder; q: LiveQuote | undefined; action: TradeAction | undefined; onClose: () => void; onChanged: () => void;
}) {
  const buying = o.status === 'entry_open';
  const current = buying ? o.entry_price ?? o.shown_price : o.exit_limit;
  const [price, setPrice] = useState(current != null ? current.toFixed(2) : '');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const n = Number(price);
  const valid = price !== '' && Number.isFinite(n) && n >= 0.01;
  const save = async () => {
    if (!valid) return;
    const r = await postJson('/api/admin/straddles/trade', { action: 'modify', id: o.id, price: n });
    setMsg(r.ok ? { ok: true, text: `Sent: ${buying ? 'buy' : 'sell'} limit to ${usd(n)}. It changes at Webull within a few seconds.` }
      : { ok: false, text: r.data?.error || 'Not sent.' });
    onChanged();
  };
  const busy = action && (action.status === 'requested' || action.status === 'sent');
  return (
    <div className={css.modify} role="group" aria-label={`Modify ${o.ticker} order`}>
      <div className={css.modifyHead}>
        <strong>Modify {buying ? 'entry (BUY, DAY)' : 'exit (SELL, GTC)'} · {name(o.ticker)} {o.strike} {o.expiry} · {o.qty ?? '—'} contracts</strong>
        <span className="m-muted">limit now {usd(current)}</span>
      </div>
      <div className={css.modifyRow}>
        <BidMidAsk q={q} onPick={v => setPrice(v.toFixed(2))} picked={valid ? n : null} />
        <label className={css.priceBox}>New limit
          <input type="number" inputMode="decimal" min={0.01} step={0.01} value={price}
            onChange={e => setPrice(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') save(); }} />
        </label>
        <button type="button" className="m-btn primary" disabled={!valid || !!busy || n === current} onClick={save}>Save</button>
        <button type="button" className="m-btn" onClick={onClose}>Close</button>
        <ActionNote a={action} />
      </div>
      {q && valid && <p className="m-muted">
        {buying ? (n >= (q.ask ?? Infinity) ? 'At or above the ask: should fill now.' : 'Below the ask: waits for the price to come to it.')
          : (n <= (q.bid ?? -Infinity) ? 'At or below the bid: should fill now.' : 'Above the bid: waits GTC for the price to come to it.')}
      </p>}
      <Notice msg={msg} />
    </div>
  );
}
