// Daily bars for the straddle scanner's chart cards (owner only).
// GET ?tickers=A,B,^VIX&from=YYYY-MM-DD -> { [ticker]: [day, open, high, low, close][] }
import { type NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { scanBars } from '@/lib/straddles';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (admin instanceof NextResponse) return admin;
  const sp = req.nextUrl.searchParams;
  const tickers = (sp.get('tickers') ?? '').split(',').map(t => t.trim()).filter(t => /^\^?[A-Z0-9.\-]{1,12}$/.test(t)).slice(0, 100);
  const from = sp.get('from') ?? '';
  if (!tickers.length) return NextResponse.json({});
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return NextResponse.json({ error: 'from must be YYYY-MM-DD' }, { status: 400 });
  return NextResponse.json(await scanBars(tickers, from));
}
