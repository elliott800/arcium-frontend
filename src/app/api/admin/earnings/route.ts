// Earnings scans (owner only). GET ?run=<run_at> -> { runs, run, rows } : the latest runs and one run's rows
// (the newest when run is left out).
import { type NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { earningsRuns, earningsRows } from '@/lib/earnings';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (admin instanceof NextResponse) return admin;
  const runs = await earningsRuns();
  const asked = req.nextUrl.searchParams.get('run');
  const run = runs.find(r => new Date(r.run_at).toISOString() === (asked && new Date(asked).toISOString())) ?? runs[0] ?? null;
  const rows = run ? await earningsRows(new Date(run.run_at).toISOString()) : [];
  return NextResponse.json({ runs, run, rows });
}
