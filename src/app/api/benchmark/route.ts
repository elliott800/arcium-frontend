// A benchmark's daily closes for the charts (from the Data Hub API), to draw beside an engine's NAV.
//   GET ?symbol=QQQ&from=YYYY-MM-DD -> { symbol, points: [[t_ms, close]] }

import { type NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { apiPoints } from '@/lib/datahubApi';

export const dynamic = 'force-dynamic';
const SYMBOLS = new Set(['QQQ', 'SPY']);

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;
  const symbol = (req.nextUrl.searchParams.get('symbol') ?? 'QQQ').toUpperCase();
  if (!SYMBOLS.has(symbol)) return NextResponse.json({ error: 'Unknown benchmark' }, { status: 400 });
  const from = Date.parse(`${req.nextUrl.searchParams.get('from') ?? '1990-01-01'}T00:00:00Z`) || 0;
  try {
    const key = `price:${symbol}`;
    const pts = ((await apiPoints([key]))[key] ?? []).map(p => [p.t > 1e11 ? p.t : p.t * 1000, p.v] as [number, number])
      .filter(([t]) => t >= from - 10 * 86_400_000);
    return NextResponse.json({ symbol, points: pts }, { headers: { 'Cache-Control': 'private, max-age=3600' } });
  } catch {
    return NextResponse.json({ error: 'The Data Hub could not be reached' }, { status: 502 });
  }
}
