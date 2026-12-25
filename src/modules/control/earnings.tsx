'use client';

// Earnings Terminal (owner): the server's daily earnings strangle scan as cards, one per stock: the trade (put and
// call legs, expiry, cost), the scan's figures, and a price chart with both strikes marked. (fair_value and edge_pct
// carry the put and call IV ratios.)
// Data: /api/admin/earnings (src/lib/earnings.ts); the charts read the same daily bars as the GEX Terminal
// (/api/admin/straddles/bars). Nothing here places a trade.
import { useMemo, useState } from 'react';
import { Page, useJson, ago } from '@/ui/kit';
import type { EarningsRow, EarningsRun } from '@/lib/earnings';
import { Chart, resample, type Bar, type Interval } from './straddles';
import css from './straddles.module.css';

type SortKey = 'ev_pct' | 'ev_profit' | 'days_to_earnings' | 'ticker';

const usd = (v: number | null | undefined, d = 2) => v == null || !Number.isFinite(v) ? '—'
  : v.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (v: number | null | undefined, d = 1) => v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`;
const vol = (v: number | null | undefined) => v == null || !Number.isFinite(v) ? '—' : `${(v * 100).toFixed(0)}%`;
const day = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
const etTime = (t: string) => new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short',
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';
const iso = (d: Date) => d.toISOString().slice(0, 10);

export default function EarningsTerminal() {
  const [run, setRun] = useState('');
  const [iv, setIv] = useState<Interval>('D');
  const [months, setMonths] = useState(6);
  const [sort, setSort] = useState<SortKey>('ev_pct');
  const scan = useJson<{ runs: EarningsRun[]; run: EarningsRun | null; rows: EarningsRow[] }>(
    `/api/admin/earnings${run ? `?run=${encodeURIComponent(run)}` : ''}`, 60_000);
  const current = scan.data?.run;
  const rows = useMemo(() => {
    const r = [...(scan.data?.rows ?? [])];
    if (sort === 'ticker') return r.sort((a, b) => a.ticker.localeCompare(b.ticker));
    if (sort === 'days_to_earnings') return r.sort((a, b) => a.days_to_earnings - b.days_to_earnings);
    return r.sort((a, b) => (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity));
  }, [scan.data, sort]);

  const from = useMemo(() => { const d = new Date(); d.setUTCMonth(d.getUTCMonth() - months); return iso(d); }, [months]);
  const tickers = rows.map(r => r.ticker).sort().join(',');
  const bars = useJson<Record<string, Bar[]>>(tickers ? `/api/admin/straddles/bars?tickers=${encodeURIComponent(tickers)}&from=${from}` : null);

  return (
    <Page title="Earnings Terminal" intro="Option trades ahead of earnings, from the server's daily scan. Owner only.">
      {scan.error && <p className="m-error">{scan.error}</p>}
      <div className={`m-card ${css.controls}`} role="group" aria-label="Scan and chart controls">
        <label className={css.ctl}>Scan
          <select className="m-input" value={current ? new Date(current.run_at).toISOString() : ''} onChange={e => setRun(e.target.value)}>
            {(scan.data?.runs ?? []).map(r => (
              <option key={r.run_at} value={new Date(r.run_at).toISOString()}>{etTime(r.run_at)} · {r.n}</option>))}
          </select>
        </label>
        <div className={css.ctl}>Interval
          <div className={css.seg} role="radiogroup" aria-label="Bar interval">
            {(['D', 'W'] as Interval[]).map(k => (
              <button key={k} type="button" role="radio" aria-checked={iv === k} className={iv === k ? css.on : ''}
                onClick={() => setIv(k)}>{k === 'D' ? 'Day' : 'Week'}</button>))}
          </div>
        </div>
        <label className={css.ctl}>Show last
          <select className="m-input" value={months} onChange={e => setMonths(Number(e.target.value))}>
            {[1, 3, 6, 12].map(m => <option key={m} value={m}>{m} month{m > 1 ? 's' : ''}</option>)}
          </select>
        </label>
        <label className={css.ctl}>Sort
          <select className="m-input" value={sort} onChange={e => setSort(e.target.value as SortKey)}>
            <option value="ev_pct">Expected profit (%)</option><option value="ev_profit">Expected profit ($)</option>
            <option value="days_to_earnings">Earnings date</option><option value="ticker">Ticker</option>
          </select>
        </label>
      </div>

      <p className="m-muted">
        {current ? <>Scan of {etTime(current.run_at)} ({ago(current.run_at)}): {rows.length} stocks. </> : scan.data ? 'No scans loaded yet. ' : 'Loading… '}
        Chart lines: C the call strike, P the put strike. Prices per share; one contract is 100 shares.
        {bars.error && <span className="m-error"> Bars: {bars.error}</span>}
      </p>

      <div className={css.grid}>
        {rows.map(r => <Card key={r.ticker} row={r} iv={iv} bars={resample(bars.data?.[r.ticker] ?? [], iv)} />)}
      </div>
    </Page>
  );
}

function Card({ row: r, bars, iv }: { row: EarningsRow; bars: Bar[]; iv: Interval }) {
  const good = (r.ev_pct ?? -1) > 0;
  return (
    <article className={`m-card ${css.card}${r.events_pos ? ` ${css.flag}` : ''}`} aria-label={`${r.ticker} earnings ${r.put_strike != null ? 'strangle' : 'call'}`}>
      <header className={css.head}>
        <strong className={css.tic}>{r.ticker}</strong>
        <span className="m-muted">{usd(r.spot)}</span>
        <span className={`m-badge ${good ? 'good' : 'bad'}`} title="Expected profit on the cost">EV {pct(r.ev_pct)}</span>
      </header>
      <dl className={css.kv}>
        {r.events_pos && <><dt>Material events</dt><dd><span className="m-badge good">{r.events_pos}</span></dd></>}
        <dt>Earnings</dt><dd>{day(r.earnings_date)} <span className="m-muted">({r.days_to_earnings}d)</span></dd>
        <dt>Value</dt><dd>{usd(r.fair_price)} <span className="m-muted">· price {r.fair_price ? pct((r.spot / r.fair_price - 1) * 100) : '—'} vs value · EPS est {usd(r.eps_estimate)} · P/E {r.pe_median?.toFixed(1) ?? '—'}</span></dd>
        <dt>Beat estimates</dt><dd>{r.beat_pct == null ? '—' : `${r.beat_pct.toFixed(0)}%`} <span className="m-muted">of the last {r.n_reported ?? '—'} earnings</span></dd>
        <dt>Expiry</dt><dd>{day(r.expiry)} <span className="m-muted">({r.dte}d)</span></dd>
        {r.put_strike != null && <><dt>Put</dt><dd>{usd(r.put_strike)} <span className="m-muted">· ask {usd(r.put_ask)} · bid {usd(r.put_bid)} · IV {vol(r.put_iv)} · OI {r.put_oi}</span></dd></>}
        <dt>Call</dt><dd>{usd(r.call_strike)} <span className="m-muted">· ask {usd(r.call_ask)} · bid {usd(r.call_bid)} · IV {vol(r.call_iv)}{r.call_delta != null && <> · Δ {r.call_delta.toFixed(2)}</>} · OI {r.call_oi}</span></dd>
        <dt>Cost</dt><dd>{usd(r.cost)} <span className="m-muted">· {usd(r.cost * 100, 0)}/{r.put_strike != null ? 'contract pair' : 'contract'}</span></dd>
        <dt>IV ratio</dt><dd>{r.vol_ratio.toFixed(2)}× <span className="m-muted">{r.fair_value != null && <>· put {r.fair_value.toFixed(2)}× · call {r.edge_pct.toFixed(2)}× </>}· {r.n_events} earnings</span></dd>
        <dt>Value day before</dt><dd>{usd(r.value_at_earnings)} <span className="m-muted">· {pct(r.gain_pct)} vs cost · at value {usd(r.fair_price)}{r.value_iv_only != null && <> · at today&apos;s price {usd(r.value_iv_only)}</>} · HV {vol(r.hv_now)}</span></dd>
        <dt>Expected profit</dt><dd><strong>{usd(r.ev_profit)}</strong> <span className="m-muted">· {usd(r.ev_profit == null ? null : r.ev_profit * 100, 0)}/{r.put_strike != null ? 'contract pair' : 'contract'}</span></dd>
      </dl>
      <Chart bars={bars} iv={iv} strike={r.spot} limit={0} label={r.ticker}
        refs={r.put_strike != null ? [[r.call_strike, 'C'], [r.put_strike, 'P']] : [[r.call_strike, 'C']]} />
    </article>
  );
}
