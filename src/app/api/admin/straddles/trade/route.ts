// Straddle click-to-trade (owner only). The server's trader bridge sends the requests to the Webull PAPER account.
// GET  -> { account, sizing, orders }
// POST { action: 'sizing', mode: 'usd'|'pct', value }        the entry size for every click
// POST { action: 'order', run_at, ticker }                    buy that scan row's straddle (prices from the stored scan)
// POST { action: 'withdraw', id }                             take back a request not yet sent
import { type NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { requestOrder, setSizing, tradeView, withdrawOrder } from '@/lib/straddles';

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
    if (!mode || !Number.isFinite(value) || value <= 0 || (mode === 'pct' && value > 100) || (mode === 'usd' && value > 1e7))
      return NextResponse.json({ error: 'Size: dollars above 0, or a percentage from 0 to 100.' }, { status: 400 });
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
  if (b.action === 'withdraw') {
    const ok = await withdrawOrder(Number(b.id));
    return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Already sent to the broker.' }, { status: 409 });
  }
  return NextResponse.json({ error: 'unknown action' }, { status: 400 });
}
