// Straddle click-to-trade (owner only). The server's trader bridge sends the requests to the Webull PAPER account.
// GET  -> { account, sizing, orders }
// POST { action: 'sizing', mode: 'usd'|'pct', value }        the entry size for every click
// POST { action: 'order', run_at, ticker }                    buy that scan row's straddle (prices from the stored scan)
// POST { action: 'withdraw', id }                             take back a request not yet sent
// POST { action: 'recalc' }                                   live quotes for the cards and open orders (the bridge)
// POST { action: 'exit', position_id }                        sell a straddle position at the live bid, GTC
// POST { action: 'modify', id, price }                        a new limit for an open entry or exit order
// POST { action: 'clear', id }                                take one order off the panel (an open one is cancelled at Webull first)
// POST { action: 'clear_all' }                                take every order off the panel the same way
import { type NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { clearAllOrders, clearOrder, requestExit, requestModify, requestOrder, requestRecalc, setSizing, tradeView, withdrawOrder } from '@/lib/straddles';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (admin instanceof NextResponse) return admin;
  return NextResponse.json(await tradeView());
}

export async function POST(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (admin instanceof NextResponse) return admin;
  const b = await req.json().catch(() => ({}));
  if (b.action === 'sizing') {
    const mode = b.mode === 'pct' ? 'pct' : b.mode === 'usd' ? 'usd' : null;
    const value = Number(b.value);
    // 1-100 % of equity, or $1 up to the account's cash balance
    const cash = Math.floor((await tradeView()).account?.cash ?? 0);
    if (!mode || !Number.isFinite(value) || value < 1 || (mode === 'pct' && value > 100) || (mode === 'usd' && value > Math.max(1, cash)))
      return NextResponse.json({ error: mode === 'usd'
        ? `Size: from $1 to the cash balance ($${cash.toLocaleString('en-US')}).`
        : 'Size: a percentage from 1 to 100.' }, { status: 400 });
    await setSizing({ mode, value });
    return NextResponse.json({ ok: true });
  }
  if (b.action === 'order') {
    const ticker = String(b.ticker ?? ''), runAt = String(b.run_at ?? '');
    if (!/^\^?[A-Z0-9.\-]{1,12}$/.test(ticker) || Number.isNaN(Date.parse(runAt)))
      return NextResponse.json({ error: 'run_at and ticker required' }, { status: 400 });
    const r = await requestOrder(new Date(runAt).toISOString(), ticker, admin.username);
    return 'error' in r ? NextResponse.json(r, { status: 409 }) : NextResponse.json({ ok: true, order: r });
  }
  if (b.action === 'recalc') {
    await requestRecalc(admin.username);
    return NextResponse.json({ ok: true });
  }
  if (b.action === 'exit') {
    const id = String(b.position_id ?? '');
    if (!/^[A-Za-z0-9_\-]{1,64}$/.test(id)) return NextResponse.json({ error: 'position_id required' }, { status: 400 });
    const r = await requestExit(id, admin.username);
    return 'error' in r ? NextResponse.json(r, { status: 409 }) : NextResponse.json(r);
  }
  if (b.action === 'modify') {
    const id = Number(b.id), price = Number(b.price);
    if (!Number.isInteger(id) || !Number.isFinite(price) || price < 0.01 || price > 100000)
      return NextResponse.json({ error: 'Price: from 0.01 up.' }, { status: 400 });
    const r = await requestModify(id, price, admin.username);
    return 'error' in r ? NextResponse.json(r, { status: 409 }) : NextResponse.json(r);
  }
  if (b.action === 'withdraw') {
    const ok = await withdrawOrder(Number(b.id));
    return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Already sent to the broker.' }, { status: 409 });
  }
  if (b.action === 'clear') {
    const id = Number(b.id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: 'id required' }, { status: 400 });
    const r = await clearOrder(id, admin.username);
    return 'error' in r ? NextResponse.json(r, { status: 409 }) : NextResponse.json({ ok: true, ...r });
  }
  if (b.action === 'clear_all') {
    return NextResponse.json({ ok: true, ...(await clearAllOrders(admin.username)) });
  }
  return NextResponse.json({ error: 'unknown action' }, { status: 400 });
}
