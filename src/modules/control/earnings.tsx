'use client';

// Earnings Terminal (owner): the server's daily earnings strangle scan, one row per stock with its put and call legs,
// cost and the scan's numbers. Data: /api/admin/earnings (src/lib/earnings.ts). Nothing here places a trade.
import { useState } from 'react';
import { Page, Table, useJson, ago, type Column } from '@/ui/kit';
import type { EarningsRow, EarningsRun } from '@/lib/earnings';

const usd = (v: number | null | undefined, d = 2) => v == null || !Number.isFinite(v) ? '—'
  : v.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (v: number | null | undefined, d = 1) => v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`;
const vol = (v: number | null | undefined) => v == null || !Number.isFinite(v) ? '—' : `${(v * 100).toFixed(0)}%`;
const day = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
const etTime = (t: string) => new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short',
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';

const COLUMNS: Column<EarningsRow>[] = [
  { key: 'rank', label: '#', numeric: true },
  { key: 'ticker', label: 'Ticker', render: r => <strong>{r.ticker}</strong> },
  { key: 'spot', label: 'Price', numeric: true, render: r => usd(r.spot) },
  { key: 'earnings_date', label: 'Earnings', render: r => `${day(r.earnings_date)} (${r.days_to_earnings} d)` },
  { key: 'expiry', label: 'Expiry', render: r => `${day(r.expiry)} (${r.dte} d)` },
  { key: 'put_strike', label: 'Put', numeric: true, render: r => `${usd(r.put_strike)} · ${usd(r.put_ask)}` },
  { key: 'call_strike', label: 'Call', numeric: true, render: r => `${usd(r.call_strike)} · ${usd(r.call_ask)}` },
  { key: 'cost', label: 'Cost', numeric: true, render: r => `${usd(r.cost)} (${usd(r.cost * 100, 0)})` },
  { key: 'hv_now', label: 'HV', numeric: true, render: r => vol(r.hv_now) },
  { key: 'vol_ratio', label: 'Vol ratio', numeric: true, render: r => `${r.vol_ratio.toFixed(2)}× (${r.n_events})` },
  { key: 'fair_value', label: 'Fair value', numeric: true, render: r => usd(r.fair_value) },
  { key: 'edge_pct', label: 'Edge', numeric: true, render: r => pct(r.edge_pct) },
  { key: 'gain_pct', label: 'Mark at earnings', numeric: true, render: r => pct(r.gain_pct) },
  { key: 'call_oi', label: 'OI put / call', numeric: true, value: r => Math.min(r.put_oi, r.call_oi), render: r => `${r.put_oi} / ${r.call_oi}` },
];

export default function EarningsTerminal() {
  const [run, setRun] = useState('');
  const scan = useJson<{ runs: EarningsRun[]; run: EarningsRun | null; rows: EarningsRow[] }>(
    `/api/admin/earnings${run ? `?run=${encodeURIComponent(run)}` : ''}`, 60_000);
  const current = scan.data?.run;
  const rows = scan.data?.rows ?? [];
  return (
    <Page title="Earnings Terminal" intro="Strangles ahead of earnings, from the server's daily scan. Owner only."
      actions={(
        <select className="m-input" aria-label="Scan" value={current ? new Date(current.run_at).toISOString() : ''} onChange={e => setRun(e.target.value)}>
          {(scan.data?.runs ?? []).map(r => (
            <option key={r.run_at} value={new Date(r.run_at).toISOString()}>{etTime(r.run_at)} · {r.n}</option>))}
        </select>
      )}>
      {scan.error && <p className="m-error">{scan.error}</p>}
      <p className="m-muted">
        {current ? <>Scan of {etTime(current.run_at)} ({ago(current.run_at)}): {rows.length} stocks. </> : scan.data ? 'No scans loaded yet. ' : 'Loading… '}
        Put and Call: strike · ask. Cost: both asks, per share (per contract pair). Vol ratio: past earnings counted in brackets.
      </p>
      <div className="m-card">
        <Table rows={rows} columns={COLUMNS} rowKey={r => r.ticker} empty="No stocks in this scan." />
      </div>
    </Page>
  );
}
