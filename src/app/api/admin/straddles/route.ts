// Straddle scans (owner only). GET ?run=<run_at> -> { runs, run, rows } : the latest runs and one run's straddles
// (the newest when run is left out).
import { type NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { scanRuns, scanRows } from '@/lib/straddles';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (admin instanceof NextResponse) return admin;
  const runs = await scanRuns();
  const asked = req.nextUrl.searchParams.get('run');
  const run = runs.find(r => new Date(r.run_at).toISOString() === (asked && new Date(asked).toISOString())) ?? runs[0] ?? null;
  const rows = run ? await scanRows(new Date(run.run_at).toISOString()) : [];
  return NextResponse.json({ runs, run, rows });
}
