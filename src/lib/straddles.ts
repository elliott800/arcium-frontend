// Straddle scans (owner only): the rows the server's scan loader writes twice a trading day, read for the
// Control panel's "GEX Terminal" dashboard (the straddle scanner). The site only reads them; it never runs a scan.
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
    for (const c of ['zone_lo', 'zone_hi', 'zone_share', 'zone_density'])
      await db.exec(`ALTER TABLE straddle_scans ADD COLUMN IF NOT EXISTS ${c} double precision`);
    await db.exec(`ALTER TABLE straddle_scans ADD COLUMN IF NOT EXISTS in_zone boolean`);
    await db.exec(`ALTER TABLE straddle_scans ADD COLUMN IF NOT EXISTS zones text`);
  })().catch(e => { ready = null; throw e; });
  return ready;
}

export interface ScanRun { run_at: string; session: string; n: number }
export interface ScanRow {
  run_at: string; session: string; ticker: string; spot: number; expiry: string; dte: number; strike: number;
  sum_atm: number; limit_price: number; ev_pct: number; ev_pct_day: number; ev_usd_day: number; touch_pct: number;
  daily_sd: number; vol_basis: string; rank: number;
  zone_lo: number | null; zone_hi: number | null; zone_share: number | null; zone_density: number | null; in_zone: boolean | null; zones: string | null;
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
    strike, sum_atm, limit_price, ev_pct, ev_pct_day, ev_usd_day, touch_pct, daily_sd, vol_basis, rank,
    zone_lo, zone_hi, zone_share, zone_density, in_zone, zones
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
    // Recalculate: the button stamps requested_at; the bridge writes live quotes and stamps done_at
    await db.exec(`CREATE TABLE IF NOT EXISTS straddle_recalc (
      id integer PRIMARY KEY, requested_at timestamptz, requested_by text, started_at timestamptz, done_at timestamptz,
      n integer, error text)`);
    await db.exec(`CREATE TABLE IF NOT EXISTS straddle_quotes (
      ticker text NOT NULL, expiry date NOT NULL, strike double precision NOT NULL, quoted_at timestamptz NOT NULL,
      spot double precision, call_bid double precision, call_ask double precision, put_bid double precision,
      put_ask double precision, sum_ask double precision, sum_bid double precision, ev_pct double precision,
      ev_pct_day double precision, ev_usd_day double precision, error text, PRIMARY KEY (ticker, expiry, strike))`);
    await db.exec(`ALTER TABLE straddle_quotes ADD COLUMN IF NOT EXISTS min_oi integer, ADD COLUMN IF NOT EXISTS min_vol integer`);
    // every position in the paper account, rewritten by the bridge on each pass (every ~4 s in market hours)
    await db.exec(`CREATE TABLE IF NOT EXISTS straddle_positions (
      position_id text PRIMARY KEY, symbol text, strategy text, instrument_type text, expiry date, strike double precision,
      legs text, qty double precision, cost_price double precision, last_price double precision, cost double precision,
      market_value double precision, upl double precision, upl_rate double precision, day_pl double precision,
      updated_at timestamptz NOT NULL DEFAULT now())`);
    // Modify (an open order's limit) and Exit (a straddle position at the bid, GTC); the bridge sends each once
    await db.exec(`CREATE TABLE IF NOT EXISTS straddle_actions (
      id bigserial PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(), created_by text, kind text NOT NULL,
      order_id bigint, position_id text, ticker text, expiry date, strike double precision, qty double precision,
      price double precision, cost_price double precision, status text NOT NULL DEFAULT 'requested', note text,
      done_at timestamptz)`);
    // Clear hides an order from the panel (the row stays, so the trade history is kept)
    await db.exec(`ALTER TABLE straddle_orders ADD COLUMN IF NOT EXISTS cleared_at timestamptz`);
    // live Webull bid / ask / mid for open orders and held straddles, rewritten on each bridge pass
    await db.exec(`CREATE TABLE IF NOT EXISTS straddle_live (
      ticker text NOT NULL, expiry date NOT NULL, strike double precision NOT NULL, call_bid double precision,
      call_ask double precision, put_bid double precision, put_ask double precision, bid double precision,
      ask double precision, mid double precision, delay_min integer, quoted_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (ticker, expiry, strike))`);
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
/** A live quote from the last Recalculate: call + put bid and ask summed, and the EV at the live ask. */
export interface StraddleQuote {
  ticker: string; expiry: string; strike: number; quoted_at: string; spot: number | null; sum_ask: number | null;
  sum_bid: number | null; ev_pct: number | null; ev_pct_day: number | null; ev_usd_day: number | null; error: string | null;
  min_oi: number | null; min_vol: number | null;     // the thinner leg's open interest and volume (contracts)
}
export interface RecalcState { requested_at: string | null; done_at: string | null; n: number | null; error: string | null }
/** A position in the paper account, as the broker reports it (straddles carry both legs in `legs`). */
export interface PaperPosition {
  position_id: string; symbol: string; strategy: string; instrument_type: string; expiry: string | null; strike: number | null;
  legs: string; qty: number | null; cost_price: number | null; last_price: number | null; cost: number | null;
  market_value: number | null; upl: number | null; upl_rate: number | null; day_pl: number | null; updated_at: string;
}
/** Live Webull quote for a straddle (summed call + put bid and ask, and the mid). */
export interface LiveQuote {
  ticker: string; expiry: string; strike: number; bid: number | null; ask: number | null; mid: number | null;
  call_bid: number | null; call_ask: number | null; put_bid: number | null; put_ask: number | null;
  delay_min: number | null; quoted_at: string;
}
/** A Modify or Exit sent from the panel, and what the broker said. */
export interface TradeAction {
  id: number; created_at: string; kind: 'modify' | 'exit' | 'cancel'; order_id: number | null; position_id: string | null;
  ticker: string | null; price: number | null; status: string; note: string | null; done_at: string | null;
}
export interface TradeView {
  account: PaperAccount | null; sizing: Sizing; orders: StraddleOrder[]; quotes: StraddleQuote[]; recalc: RecalcState | null;
  positions: PaperPosition[]; live: LiveQuote[]; actions: TradeAction[];
}
const DEFAULT_SIZING: Sizing = { mode: 'usd', value: 1000 };

export async function tradeView(): Promise<TradeView> {
  await ensureTrade();
  const db = getDb();
  const [account, sizing, orders, quotes, recalc, positions, live, actions] = await Promise.all([
    db.prepare(`SELECT cash, market_value, equity, unrealized_pl, account_class, error, updated_at FROM straddle_account WHERE id = 1`).get(),
    db.prepare(`SELECT mode, value FROM straddle_sizing WHERE id = 1`).get(),
    db.prepare(`SELECT id, created_at, ticker, to_char(expiry, 'YYYY-MM-DD') AS expiry, strike, shown_price, exit_limit, size_mode,
      size_value, status, qty, entry_price, entry_fill, exit_fill, note, updated_at FROM straddle_orders WHERE cleared_at IS NULL
      ORDER BY id DESC LIMIT 50`).all(),
    db.prepare(`SELECT ticker, to_char(expiry, 'YYYY-MM-DD') AS expiry, strike, quoted_at, spot, sum_ask, sum_bid, ev_pct,
      ev_pct_day, ev_usd_day, min_oi, min_vol, error FROM straddle_quotes WHERE quoted_at > now() - interval '7 days'`).all(),
    db.prepare(`SELECT requested_at, done_at, n, error FROM straddle_recalc WHERE id = 1`).get(),
    db.prepare(`SELECT position_id, symbol, strategy, instrument_type, to_char(expiry, 'YYYY-MM-DD') AS expiry, strike, legs, qty,
      cost_price, last_price, cost, market_value, upl, upl_rate, day_pl, updated_at FROM straddle_positions ORDER BY symbol`).all(),
    db.prepare(`SELECT ticker, to_char(expiry, 'YYYY-MM-DD') AS expiry, strike, bid, ask, mid, call_bid, call_ask, put_bid,
      put_ask, delay_min, quoted_at FROM straddle_live WHERE quoted_at > now() - interval '1 day'`).all(),
    db.prepare(`SELECT id, created_at, kind, order_id, position_id, ticker, price, status, note, done_at FROM straddle_actions
      WHERE created_at > now() - interval '1 day' ORDER BY id DESC LIMIT 30`).all(),
  ]);
  return { account: (account as PaperAccount | undefined) ?? null, sizing: (sizing as Sizing | undefined) ?? DEFAULT_SIZING,
    orders: orders as unknown as StraddleOrder[], quotes: quotes as unknown as StraddleQuote[],
    recalc: (recalc as RecalcState | undefined) ?? null, positions: positions as unknown as PaperPosition[],
    live: live as unknown as LiveQuote[], actions: actions as unknown as TradeAction[] };
}

/** Exit a straddle position: the bridge sells it at the live bid (Webull), GTC, or reprices an open sell already on it. */
export async function requestExit(positionId: string, by: string): Promise<{ ok: true } | { error: string }> {
  await ensureTrade();
  const db = getDb();
  const pos = await db.prepare(`SELECT symbol, to_char(expiry, 'YYYY-MM-DD') AS expiry, strike, qty, cost_price, legs, strategy
    FROM straddle_positions WHERE position_id = ?`).get(positionId) as
    { symbol: string; expiry: string | null; strike: number | null; qty: number | null; cost_price: number | null; strategy: string } | undefined;
  if (!pos) return { error: 'That position is no longer in the account.' };
  if (pos.strategy !== 'STRADDLE' || !pos.expiry || pos.strike == null) return { error: 'Only straddle positions can be exited here.' };
  if (!pos.qty || pos.qty < 1) return { error: 'No contracts to sell.' };
  const busy = await db.prepare(`SELECT 1 FROM straddle_actions WHERE position_id = ? AND status IN ('requested', 'sent')
    AND created_at > now() - interval '10 minutes'`).get(positionId);
  if (busy) return { error: `${pos.symbol}: an exit is already on its way.` };
  await db.prepare(`INSERT INTO straddle_actions (created_by, kind, position_id, ticker, expiry, strike, qty, cost_price)
    VALUES (?, 'exit', ?, ?, ?::date, ?, ?, ?)`).run(by, positionId, pos.symbol, pos.expiry, pos.strike, pos.qty, pos.cost_price);
  return { ok: true };
}

/** A new limit price for an open entry or exit order (the bridge replaces it at Webull; quantity and TIF stay). */
export async function requestModify(orderId: number, price: number, by: string): Promise<{ ok: true } | { error: string }> {
  await ensureTrade();
  const db = getDb();
  const o = await db.prepare(`SELECT ticker, to_char(expiry, 'YYYY-MM-DD') AS expiry, strike, status FROM straddle_orders WHERE id = ?`)
    .get(orderId) as { ticker: string; expiry: string; strike: number; status: string } | undefined;
  if (!o) return { error: 'That order was not found.' };
  if (o.status !== 'entry_open' && o.status !== 'exit_open') return { error: 'Only an open entry or exit can be modified.' };
  const busy = await db.prepare(`SELECT 1 FROM straddle_actions WHERE order_id = ? AND status IN ('requested', 'sent')
    AND created_at > now() - interval '10 minutes'`).get(orderId);
  if (busy) return { error: 'A change to that order is already on its way.' };
  await db.prepare(`INSERT INTO straddle_actions (created_by, kind, order_id, ticker, expiry, strike, price)
    VALUES (?, 'modify', ?, ?, ?::date, ?, ?)`).run(by, orderId, o.ticker, o.expiry, o.strike, Math.round(price * 100) / 100);
  return { ok: true };
}

/** Ask the server's bridge for live quotes (latest scan + open orders); it answers within about a minute. */
export async function requestRecalc(by: string): Promise<void> {
  await ensureTrade();
  await getDb().prepare(`INSERT INTO straddle_recalc (id, requested_at, requested_by) VALUES (1, now(), ?)
    ON CONFLICT (id) DO UPDATE SET requested_at = now(), requested_by = EXCLUDED.requested_by`).run(by);
}

export async function setSizing(s: Sizing): Promise<void> {
  await ensureTrade();
  await getDb().prepare(`INSERT INTO straddle_sizing (id, mode, value) VALUES (1, ?, ?)
    ON CONFLICT (id) DO UPDATE SET mode = EXCLUDED.mode, value = EXCLUDED.value, updated_at = now()`).run(s.mode, s.value);
}

/** A buy request for one scan row. Prices come from the server's tables, never from the browser: the latest
 *  Recalculate quote when it is newer than the scan and under 30 minutes old, otherwise the scan's sum ATM. */
export async function requestOrder(runAt: string, ticker: string, by: string): Promise<StraddleOrder | { error: string }> {
  await ensureTrade();
  const db = getDb();
  const row = await db.prepare(`SELECT ticker, expiry, strike, sum_atm, limit_price, in_zone FROM straddle_scans
    WHERE run_at = ?::timestamptz AND ticker = ?`).get(runAt, ticker) as { expiry: string; strike: number; sum_atm: number; limit_price: number; in_zone: boolean | null } | undefined;
  if (!row) return { error: 'That scan row was not found.' };
  if (row.in_zone === false) return { error: 'That straddle is outside its GEX zones.' };
  if (ticker.startsWith('^')) return { error: 'Index options (VIX) are not traded from the panel.' };
  const open = await db.prepare(`SELECT 1 FROM straddle_orders WHERE ticker = ? AND expiry = ?::date AND strike = ?
    AND status IN ('requested', 'entry_open')`).get(ticker, row.expiry, row.strike);
  if (open) return { error: `${ticker} already has an entry waiting.` };
  const sizing = (await db.prepare(`SELECT mode, value FROM straddle_sizing WHERE id = 1`).get() as Sizing | undefined) ?? DEFAULT_SIZING;
  const live = await db.prepare(`SELECT sum_ask FROM straddle_quotes WHERE ticker = ? AND expiry = ?::date AND strike = ?
    AND error IS NULL AND sum_ask > 0 AND quoted_at > ?::timestamptz AND quoted_at > now() - interval '30 minutes'`)
    .get(ticker, row.expiry, row.strike, runAt) as { sum_ask: number } | undefined;
  const shown = live?.sum_ask ?? row.sum_atm;
  return await db.prepare(`INSERT INTO straddle_orders (created_by, run_at, ticker, expiry, strike, shown_price, exit_limit, size_mode, size_value)
    VALUES (?, ?::timestamptz, ?, ?::date, ?, ?, ?, ?, ?) RETURNING id, status`)
    .get(by, runAt, ticker, row.expiry, row.strike, shown, row.limit_price, sizing.mode, sizing.value) as StraddleOrder;
}

/** Withdraw a request the trader hasn't picked up yet (an order already at the broker is cancelled there). */
export async function withdrawOrder(id: number): Promise<boolean> {
  await ensureTrade();
  const r = await getDb().prepare(`UPDATE straddle_orders SET status = 'withdrawn', note = 'withdrawn before it was sent',
    updated_at = now() WHERE id = ? AND status = 'requested'`).run(id);
  return (r.changes ?? 0) > 0;
}

// ── Clear: take orders off the panel, one or all ──
// A finished order (closed, cancelled, failed, withdrawn) is hidden at once; a request not yet sent is withdrawn and
// hidden; an order open at Webull (entry or exit working) gets a cancel through the bridge, which hides it once
// Webull confirms. Rows are never deleted: cleared_at hides them, so the trade history stays in the database.
const FINISHED = ['closed', 'entry_cancelled', 'exit_cancelled', 'failed', 'withdrawn'];

type ClearResult = { cleared: number; cancelling: number; skipped: number };

async function clearRow(db: ReturnType<typeof getDb>, o: { id: number; ticker: string; expiry: string; strike: number; status: string },
  by: string): Promise<'cleared' | 'cancelling' | 'skipped'> {
  if (FINISHED.includes(o.status)) {
    const r = await db.prepare(`UPDATE straddle_orders SET cleared_at = now() WHERE id = ? AND cleared_at IS NULL`).run(o.id);
    return (r.changes ?? 0) > 0 ? 'cleared' : 'skipped';
  }
  if (o.status === 'requested') {
    const r = await db.prepare(`UPDATE straddle_orders SET status = 'withdrawn', note = 'withdrawn and cleared before it was sent',
      cleared_at = now(), updated_at = now() WHERE id = ? AND status = 'requested'`).run(o.id);
    return (r.changes ?? 0) > 0 ? 'cleared' : 'skipped';      // the bridge took it meanwhile: clear it again once it is open
  }
  if (o.status === 'entry_open' || o.status === 'exit_open') {
    const busy = await db.prepare(`SELECT 1 FROM straddle_actions WHERE order_id = ? AND status IN ('requested', 'sent')
      AND created_at > now() - interval '10 minutes'`).get(o.id);
    if (busy) return 'skipped';
    await db.prepare(`INSERT INTO straddle_actions (created_by, kind, order_id, ticker, expiry, strike)
      VALUES (?, 'cancel', ?, ?, ?::date, ?)`).run(by, o.id, o.ticker, o.expiry, o.strike);
    return 'cancelling';
  }
  return 'skipped';
}

/** Clear one order (see above). */
export async function clearOrder(id: number, by: string): Promise<ClearResult | { error: string }> {
  await ensureTrade();
  const db = getDb();
  const o = await db.prepare(`SELECT id, ticker, to_char(expiry, 'YYYY-MM-DD') AS expiry, strike, status FROM straddle_orders
    WHERE id = ? AND cleared_at IS NULL`).get(id) as { id: number; ticker: string; expiry: string; strike: number; status: string } | undefined;
  if (!o) return { error: 'That order is not on the panel.' };
  const r = await clearRow(db, o, by);
  if (r === 'skipped') return { error: o.status === 'requested' ? 'It was just sent to Webull; clear it again to cancel it there.' : 'A change to that order is already on its way.' };
  return { cleared: r === 'cleared' ? 1 : 0, cancelling: r === 'cancelling' ? 1 : 0, skipped: 0 };
}

/** Clear every order on the panel: finished ones and requests at once, open ones cancelled at Webull first. */
export async function clearAllOrders(by: string): Promise<ClearResult> {
  await ensureTrade();
  const db = getDb();
  const rows = await db.prepare(`SELECT id, ticker, to_char(expiry, 'YYYY-MM-DD') AS expiry, strike, status FROM straddle_orders
    WHERE cleared_at IS NULL`).all() as { id: number; ticker: string; expiry: string; strike: number; status: string }[];
  const out: ClearResult = { cleared: 0, cancelling: 0, skipped: 0 };
  for (const o of rows) out[await clearRow(db, o, by)] += 1;
  return out;
}
