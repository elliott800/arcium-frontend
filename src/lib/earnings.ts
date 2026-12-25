// Earnings scans (owner only): the rows the server's scan loader writes once a trading day, read for the Control
// panel's "Earnings Terminal". The site only reads them; it never runs a scan.
import { getDb } from '@/lib/db';

let ready: Promise<void> | null = null;

/** The table, created here too so a fresh database (or the local sim) answers with nothing, not an error. */
function ensure(): Promise<void> {
  ready ??= getDb().exec(`CREATE TABLE IF NOT EXISTS earnings_scans (
      run_at timestamptz NOT NULL, ticker text NOT NULL, spot double precision, earnings_date date,
      days_to_earnings integer, expiry date, dte integer, sigma10 double precision, put_strike double precision,
      call_strike double precision, put_ask double precision, call_ask double precision, put_bid double precision,
      call_bid double precision, cost double precision, put_iv double precision, call_iv double precision,
      put_oi integer, call_oi integer, hv_now double precision, vol_ratio double precision, n_events integer,
      value_at_earnings double precision, gain_pct double precision, fair_value double precision, edge_pct double precision,
      rank integer, PRIMARY KEY (run_at, ticker))`)
    .then(() => getDb().exec('ALTER TABLE earnings_scans ADD COLUMN IF NOT EXISTS ev_profit double precision'))
    .then(() => getDb().exec('ALTER TABLE earnings_scans ADD COLUMN IF NOT EXISTS ev_pct double precision'))
    .then(() => getDb().exec('ALTER TABLE earnings_scans ADD COLUMN IF NOT EXISTS eps_estimate double precision'))
    .then(() => getDb().exec('ALTER TABLE earnings_scans ADD COLUMN IF NOT EXISTS pe_median double precision'))
    .then(() => getDb().exec('ALTER TABLE earnings_scans ADD COLUMN IF NOT EXISTS fair_price double precision'))
    .then(() => getDb().exec('ALTER TABLE earnings_scans ADD COLUMN IF NOT EXISTS beat_pct double precision'))
    .then(() => getDb().exec('ALTER TABLE earnings_scans ADD COLUMN IF NOT EXISTS n_reported integer'))
    .then(() => getDb().exec('ALTER TABLE earnings_scans ADD COLUMN IF NOT EXISTS call_delta double precision'))
    .then(() => getDb().exec('ALTER TABLE earnings_scans ADD COLUMN IF NOT EXISTS events_pos text'))
    .then(() => getDb().exec('ALTER TABLE earnings_scans ADD COLUMN IF NOT EXISTS value_iv_only double precision'))
    .then(() => undefined).catch(e => { ready = null; throw e; });
  return ready;
}

export interface EarningsRun { run_at: string; n: number }
export interface EarningsRow {
  run_at: string; ticker: string; spot: number; earnings_date: string; days_to_earnings: number; expiry: string;
  dte: number; sigma10: number; put_strike: number | null; call_strike: number; put_ask: number | null; call_ask: number;
  put_bid: number | null; call_bid: number | null; cost: number; put_iv: number | null; call_iv: number; put_oi: number | null;
  call_oi: number; hv_now: number; vol_ratio: number; n_events: number; value_at_earnings: number; gain_pct: number;
  fair_value: number | null; edge_pct: number; rank: number; ev_profit: number | null; ev_pct: number | null;
  eps_estimate: number | null; pe_median: number | null; fair_price: number | null; beat_pct: number | null; n_reported: number | null; call_delta: number | null; events_pos: string | null; value_iv_only: number | null;
}

/** The latest runs (newest first). */
export async function earningsRuns(limit = 30): Promise<EarningsRun[]> {
  await ensure();
  return await getDb().prepare(`SELECT run_at, count(*)::int AS n FROM earnings_scans
    GROUP BY run_at ORDER BY run_at DESC LIMIT ?`).all(limit) as unknown as EarningsRun[];
}

/** One run's rows, in the scan's rank order. */
export async function earningsRows(runAt: string): Promise<EarningsRow[]> {
  await ensure();
  return await getDb().prepare(`SELECT run_at, ticker, spot, to_char(earnings_date, 'YYYY-MM-DD') AS earnings_date,
    days_to_earnings, to_char(expiry, 'YYYY-MM-DD') AS expiry, dte, sigma10, put_strike, call_strike, put_ask, call_ask,
    put_bid, call_bid, cost, put_iv, call_iv, put_oi, call_oi, hv_now, vol_ratio, n_events, value_at_earnings, gain_pct,
    fair_value, edge_pct, rank, ev_profit, ev_pct, eps_estimate, pe_median, fair_price, beat_pct, n_reported, call_delta, events_pos, value_iv_only FROM earnings_scans WHERE run_at = ?::timestamptz ORDER BY rank`).all(runAt) as unknown as EarningsRow[];
}
