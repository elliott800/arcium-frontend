// A controller machine reads the run (off / simulated / live) requested for each of its engines on the Engine Hangar.
// Signed with the machine's own name and key; a machine gets only its own engines' requests.
//   GET -> { engines: { <engine>: { run, requested_at } } }

import { type NextRequest, NextResponse } from 'next/server';
import { authenticateMachine } from '@/lib/machine-auth';
import { runsForMachine } from '@/lib/engineRuns';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const machine = await authenticateMachine(req);
  if (!machine) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return NextResponse.json({ engines: await runsForMachine(machine) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Could not read the run requests' }, { status: 500 });
  }
}
