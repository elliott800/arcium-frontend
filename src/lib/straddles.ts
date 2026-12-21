// Straddle scans (owner only): the rows the server's scan loader writes twice a trading day, read for the
// Control panel's "Straddle scanner" dashboard. The site only reads them; it never runs a scan.
import { getDb } from '@/lib/db';

let ready: Promise<void> | null = null;

/** The two tables, created here too so a fresh database (or the local sim) answers with nothing, not an error. */
function ensure(): Promise<void> {
  ready ??= (async () => {
    const db = getDb();
    await db.exec(`CREATE TABLE IF NOT EXISTS straddle_scans (
      run_at timestamptz NOT NULL, session text NOT NULL, ticker text NOT NULL, spot double precision,
      expiry date, dte integer, strike double precision, sum_atm double precision, limit_price double precision,
      ev_pct double precision, ev_pct_day double precision, ev_usd_day double precision, touch_pct double precision,
      daily_sd double precision, vol_basis text, rank integer, PRIMARY KEY (run_at, ticker))`);
    await db.exec(`CREATE TABLE IF NOT EXISTS straddle_bars (
      ticker text NOT NULL, day date NOT NULL, open double precision, high double precision, low double precision,
      close double precision, PRIMARY KEY (ticker, day))`);
  })().catch(e => { ready = null; throw e; });
  return ready;
}

export interface ScanRun { run_at: string; session: string; n: number }
export interface ScanRow {
  run_at: string; session: string; ticker: string; spot: number; expiry: string; dte: number; strike: number;
  sum_atm: number; limit_price: number; ev_pct: number; ev_pct_day: number; ev_usd_day: number; touch_pct: number;
  daily_sd: number; vol_basis: string; rank: number;
}

/** The latest runs (newest first). */
export async function scanRuns(limit = 30): Promise<ScanRun[]> {
  await ensure();
  return await getDb().prepare(`SELECT run_at, session, count(*)::int AS n FROM straddle_scans
    GROUP BY run_at, session ORDER BY run_at DESC LIMIT ?`).all(limit) as unknown as ScanRun[];
}

/** One run's straddles, best EV first. */
export async function scanRows(runAt: string): Promise<ScanRow[]> {
  await ensure();
  return await getDb().prepare(`SELECT run_at, session, ticker, spot, to_char(expiry, 'YYYY-MM-DD') AS expiry, dte,
    strike, sum_atm, limit_price, ev_pct, ev_pct_day, ev_usd_day, touch_pct, daily_sd, vol_basis, rank
    FROM straddle_scans WHERE run_at = ?::timestamptz ORDER BY rank`).all(runAt) as unknown as ScanRow[];
}

/** Daily bars from `from` on, per ticker, as [day, open, high, low, close]. */
export async function scanBars(tickers: string[], from: string): Promise<Record<string, [string, number, number, number, number][]>> {
  await ensure();
  const rows = await getDb().prepare(`SELECT ticker, to_char(day, 'YYYY-MM-DD') AS day, open, high, low, close
    FROM straddle_bars WHERE ticker = ANY(?::text[]) AND day >= ?::date ORDER BY ticker, day`)
    .all(tickers, from) as unknown as { ticker: string; day: string; open: number; high: number; low: number; close: number }[];
  const out: Record<string, [string, number, number, number, number][]> = {};
  for (const r of rows) (out[r.ticker] ??= []).push([r.day, r.open, r.high, r.low, r.close]);
  return out;
}
