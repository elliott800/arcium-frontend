// A controller machine reads the broker account linked to each of its engines (from the engine cards in the Engine
// Hangar), decrypted, to run them. Signed with the machine's own name and key; a machine gets only its own engines' links.
//   GET -> { engines: { <engine>: { set_name, broker, environment, api_key, account_id, account_label, updated_at } } }

import { type NextRequest, NextResponse } from 'next/server';
import { authenticateMachine } from '@/lib/machine-auth';
import { linksForMachine } from '@/lib/brokerSets';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const machine = await authenticateMachine(req);
  if (!machine) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return NextResponse.json({ engines: await linksForMachine(machine) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Could not read the broker accounts' }, { status: 500 });
  }
}
