// API: one silo's engine data (NAV, portfolio, equity curve; a lean equity-only mode for cards).

import { type NextRequest, NextResponse } from 'next/server';
import { FUND_MACHINES, getBackendNav, getSiloNavData, getSiloPortfolioData, getEquityCurve, getPortfolioAllocs } from '@/lib/db';
import { requireUser, scopedUsername } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

// GET ?engineKind=simulated|live                  -> { nav, portfolio, equityCurve, portfolioAllocs }  (everything)
// GET ?engineKind=...&only=equity&points=N         -> { equityCurve }  (N evenly spaced points, the last one kept):
//     what a sparkline needs. The full answer is ~4 MB for a long-running engine; this is a few KB.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ siloName: string }> }
) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;
  const { siloName } = await params;
  const sp = req.nextUrl.searchParams;
  const username   = scopedUsername(user, sp.get('username'));
  const engineKind = sp.get('engineKind') ?? 'simulated';
  const machine    = sp.get('machine');                 // the controller the engine runs on (optional)
  const fresh = user.role === 'admin' && engineKind === 'live' && !!machine && FUND_MACHINES.has(machine) ? siloName : null;

  if (sp.get('only') === 'equity') {
    const points = Math.min(5000, Math.max(2, Number(sp.get('points')) || 300));
    const curve = await withFreshLive(await getEquityCurve(username, siloName, engineKind, machine) as Point[], fresh);
    return NextResponse.json({ equityCurve: thin(curve, points), total: curve.length });
  }

  const [nav, portfolio, equityCurve, portfolioAllocs] = await Promise.all([
    getSiloNavData(username, siloName, engineKind),
    getSiloPortfolioData(username, siloName, engineKind),
    getEquityCurve(username, siloName, engineKind, machine).then(c => withFreshLive(c as Point[], fresh)),
    getPortfolioAllocs(username, siloName, engineKind, machine),
  ]);

  return NextResponse.json({ nav, portfolio, equityCurve, portfolioAllocs });
}

type Point = { cycle_time: string; balance: number | null; equity: number | null;
                unrealised_pnl?: number | null; margin_used?: number | null; pnl?: number | null };

/** engine: a live engine of the server machine (the owner's hangar, admin only), else null: the live curve's last 3 days by the minute, read as
 *  it happens from the engine's own NAV (backend_nav: engine, kind, time, NAV only); the synced rows before that. */
async function withFreshLive(rows: Point[], engine: string | null): Promise<Point[]> {
  if (!engine) return rows;
  const fresh = await getBackendNav([engine], 'live', new Date(Date.now() - 3 * 864e5));
  if (!fresh.length) return rows;
  const from = Date.parse(fresh[0].at);
  return [...rows.filter(r => Date.parse(r.cycle_time) < from),
          ...fresh.map(r => ({ cycle_time: `${r.at.slice(0, 16)}:00Z`, balance: r.nav, equity: r.nav,
                               unrealised_pnl: null, margin_used: null, pnl: null }))];
}

/** n evenly spaced rows, always including the first and the last. */
function thin<T>(rows: T[], n: number): T[] {
  if (rows.length <= n) return rows;
  const out: T[] = [];
  for (let i = 0; i < n; i++) out.push(rows[Math.round((i * (rows.length - 1)) / (n - 1))]);
  return out;
}
