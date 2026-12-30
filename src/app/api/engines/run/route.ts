// Engine Hangar (admins): the run a backend engine should keep, Off / Simulated / Live (OANDA practice only).
//   GET                                -> { requests: [{ machine_name, engine, run, requested_by, requested_at }] }
//   PUT { machine_name, engine, run }  -> request it; the machine applies it at its next report (within a minute)

import { type NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { listRuns, requestRun } from '@/lib/engineRuns';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET(req: NextRequest) {
  const user = await requireAdmin(req);
  if (user instanceof NextResponse) return user;
  try { return NextResponse.json({ requests: await listRuns() }, { headers: NO_STORE }); }
  catch { return NextResponse.json({ error: 'Could not read the run requests.' }, { status: 500 }); }
}

export async function PUT(req: NextRequest) {
  const user = await requireAdmin(req);
  if (user instanceof NextResponse) return user;
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  try {
    await requestRun(String(b.machine_name ?? ''), String(b.engine ?? ''), String(b.run ?? ''), user.username);
    return NextResponse.json({ requests: await listRuns() }, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: 'Could not request that run.' }, { status: 400 });
  }
}
