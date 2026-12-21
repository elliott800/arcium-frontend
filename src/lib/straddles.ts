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

// ── click to trade (Webull paper account) ──
// The site only writes requests and reads results. The server's trader bridge (host cron, every minute in market
// hours) places them on the Webull PAPER account, sets the exit after the fill, and writes the account snapshot.
let tradeReady: Promise<void> | null = null;
function ensureTrade(): Promise<void> {
  tradeReady ??= (async () => {
    await ensure();
    const db = getDb();
    await db.exec(`CREATE TABLE IF NOT EXISTS straddle_orders (
      id bigserial PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(), created_by text,
      run_at timestamptz, ticker text NOT NULL, expiry date NOT NULL, strike double precision NOT NULL,
      shown_price double precision NOT NULL, exit_limit double precision NOT NULL,
      size_mode text NOT NULL, size_value double precision NOT NULL,
      status text NOT NULL DEFAULT 'requested', qty integer, entry_price double precision, entry_order_id text,
      entry_fill double precision, exit_order_id text, exit_fill double precision, note text,
      updated_at timestamptz NOT NULL DEFAULT now())`);
    await db.exec(`CREATE TABLE IF NOT EXISTS straddle_account (
      id integer PRIMARY KEY, cash double precision, market_value double precision, equity double precision,
      unrealized_pl double precision, account_class text, error text, updated_at timestamptz NOT NULL DEFAULT now())`);
    await db.exec(`CREATE TABLE IF NOT EXISTS straddle_sizing (
      id integer PRIMARY KEY, mode text NOT NULL, value double precision NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`);
  })().catch(e => { tradeReady = null; throw e; });
  return tradeReady;
}

export type SizeMode = 'usd' | 'pct';
export interface Sizing { mode: SizeMode; value: number }
export interface PaperAccount { cash: number | null; market_value: number | null; equity: number | null; unrealized_pl: number | null; account_class: string | null; error: string | null; updated_at: string }
export interface StraddleOrder {
  id: number; created_at: string; ticker: string; expiry: string; strike: number; shown_price: number; exit_limit: number;
  size_mode: SizeMode; size_value: number; status: string; qty: number | null; entry_price: number | null; entry_fill: number | null;
  exit_fill: number | null; note: string | null; updated_at: string;
}
const DEFAULT_SIZING: Sizing = { mode: 'usd', value: 1000 };

export async function tradeView(): Promise<{ account: PaperAccount | null; sizing: Sizing; orders: StraddleOrder[] }> {
  await ensureTrade();
  const db = getDb();
  const [account, sizing, orders] = await Promise.all([
    db.prepare(`SELECT cash, market_value, equity, unrealized_pl, account_class, error, updated_at FROM straddle_account WHERE id = 1`).get(),
    db.prepare(`SELECT mode, value FROM straddle_sizing WHERE id = 1`).get(),
    db.prepare(`SELECT id, created_at, ticker, to_char(expiry, 'YYYY-MM-DD') AS expiry, strike, shown_price, exit_limit, size_mode,
      size_value, status, qty, entry_price, entry_fill, exit_fill, note, updated_at FROM straddle_orders ORDER BY id DESC LIMIT 50`).all(),
  ]);
  return { account: (account as PaperAccount | undefined) ?? null, sizing: (sizing as Sizing | undefined) ?? DEFAULT_SIZING,
    orders: orders as unknown as StraddleOrder[] };
}

export async function setSizing(s: Sizing): Promise<void> {
  await ensureTrade();
  await getDb().prepare(`INSERT INTO straddle_sizing (id, mode, value) VALUES (1, ?, ?)
    ON CONFLICT (id) DO UPDATE SET mode = EXCLUDED.mode, value = EXCLUDED.value, updated_at = now()`).run(s.mode, s.value);
}

/** A buy request for one scan row. Prices come from the stored scan, never from the browser. */
export async function requestOrder(runAt: string, ticker: string, by: string): Promise<StraddleOrder | { error: string }> {
  await ensureTrade();
  const db = getDb();
  const row = await db.prepare(`SELECT ticker, expiry, strike, sum_atm, limit_price FROM straddle_scans
    WHERE run_at = ?::timestamptz AND ticker = ?`).get(runAt, ticker) as { expiry: string; strike: number; sum_atm: number; limit_price: number } | undefined;
  if (!row) return { error: 'That scan row was not found.' };
  if (ticker.startsWith('^')) return { error: 'Index options (VIX) are not traded from the panel.' };
  const open = await db.prepare(`SELECT 1 FROM straddle_orders WHERE ticker = ? AND expiry = ?::date AND strike = ?
    AND status IN ('requested', 'entry_open')`).get(ticker, row.expiry, row.strike);
  if (open) return { error: `${ticker} already has an entry waiting.` };
  const sizing = (await db.prepare(`SELECT mode, value FROM straddle_sizing WHERE id = 1`).get() as Sizing | undefined) ?? DEFAULT_SIZING;
  return await db.prepare(`INSERT INTO straddle_orders (created_by, run_at, ticker, expiry, strike, shown_price, exit_limit, size_mode, size_value)
    VALUES (?, ?::timestamptz, ?, ?::date, ?, ?, ?, ?, ?) RETURNING id, status`)
    .get(by, runAt, ticker, row.expiry, row.strike, row.sum_atm, row.limit_price, sizing.mode, sizing.value) as StraddleOrder;
}

/** Withdraw a request the trader hasn't picked up yet (an order already at the broker is cancelled there). */
export async function withdrawOrder(id: number): Promise<boolean> {
  await ensureTrade();
  const r = await getDb().prepare(`UPDATE straddle_orders SET status = 'withdrawn', note = 'withdrawn before it was sent',
    updated_at = now() WHERE id = ? AND status = 'requested'`).run(id);
  return (r.changes ?? 0) > 0;
}
