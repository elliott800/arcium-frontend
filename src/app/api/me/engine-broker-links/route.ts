// Engine Hangar: which broker account each engine trades. The signed-in person's accounts (names and last 4 characters
// only) and their engines' links; an engine on a machine the person may use is linked from its card.
//   GET                                                -> { options: [{ set_id, set_name, broker, environment, account_key, label, hint }], links }
//   PUT { machine_name, engine, set_id, account_key }  -> link (set_id empty: unlink)

import { type NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { mayUseMachine } from '@/lib/db';
import { isDemo } from '@/lib/site-mode';
import { BrokerSetError, linkOptions, setEngineLink } from '@/lib/brokerSets';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;
  if (isDemo || user.demo_expires_at) return NextResponse.json({ options: [], links: [] }, { headers: NO_STORE });
  try { return NextResponse.json(await linkOptions(user.username), { headers: NO_STORE }); }
  catch { return NextResponse.json({ error: 'Could not read the broker accounts.' }, { status: 500 }); }
}

export async function PUT(req: NextRequest) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;
  if (isDemo || user.demo_expires_at) return NextResponse.json({ error: 'The demo cannot link broker accounts.' }, { status: 403 });
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  const machine = String(b.machine_name ?? '');
  if (!machine || !(await mayUseMachine(user, machine))) return NextResponse.json({ error: 'You cannot use that machine.' }, { status: 403 });
  try {
    await setEngineLink(user.username, machine, String(b.engine ?? ''), b.set_id ? String(b.set_id) : null, b.account_key ? String(b.account_key) : null);
    return NextResponse.json(await linkOptions(user.username), { headers: NO_STORE });
  } catch (e) {
    if (e instanceof BrokerSetError) return NextResponse.json({ error: e.message }, { status: 400 });
    return NextResponse.json({ error: 'Could not link the engine.' }, { status: 500 });
  }
}
