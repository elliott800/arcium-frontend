// The signed-in person's broker API sets (Brokerage accounts, /account/brokers). Their own sets only; the API key and
// account IDs are write-only here: GET returns names and the last 4 characters, never the values.
//   GET                                   -> { sets, brokers, environments, can_store }
//   POST   { name, broker, environment, api_key, app_secret?, secret_key?, public_key?, accounts: [{ id, label }] }
//   PATCH  { id, name?, broker?, environment?, api_key?, add_accounts?, rename_account?: key, label?,
//            edit_account?: key, account_id?, label?, remove_account?: key,
//            app_secret?, secret_key?, public_key? (set), clear?: ['app_secret' | 'secret_key' | 'public_key'] }
// Engines are linked to an account from their card in the Engine Hangar (/api/me/engine-broker-links).
//   DELETE { id }

import { type NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { hasSecretKey } from '@/lib/secrets';
import { isDemo } from '@/lib/site-mode';
import { BROKERS, ENVIRONMENTS, BrokerSetError, createSet, deleteSet, listSets, updateSet } from '@/lib/brokerSets';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store' };

async function guard(req: NextRequest) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;
  if (isDemo || user.demo_expires_at) return NextResponse.json({ error: 'The demo cannot store broker keys.' }, { status: 403 });
  return user;
}

function fail(e: unknown) {
  if (e instanceof BrokerSetError) return NextResponse.json({ error: e.message }, { status: 400, headers: NO_STORE });
  console.error('broker-sets:', (e as Error)?.name);
  return NextResponse.json({ error: 'Could not save the broker set.' }, { status: 500, headers: NO_STORE });
}

export async function GET(req: NextRequest) {
  const user = await guard(req);
  if (user instanceof NextResponse) return user;
  try {
    return NextResponse.json({ sets: await listSets(user.username), brokers: BROKERS, environments: ENVIRONMENTS,
      can_store: hasSecretKey() }, { headers: NO_STORE });
  } catch (e) { return fail(e); }
}

export async function POST(req: NextRequest) {
  const user = await guard(req);
  if (user instanceof NextResponse) return user;
  if (!hasSecretKey()) return NextResponse.json({ error: 'Key storage is not set up on this site.' }, { status: 503 });
  try {
    await createSet(user.username, await req.json().catch(() => ({})));
    return NextResponse.json({ sets: await listSets(user.username) }, { headers: NO_STORE });
  } catch (e) { return fail(e); }
}

export async function PATCH(req: NextRequest) {
  const user = await guard(req);
  if (user instanceof NextResponse) return user;
  if (!hasSecretKey()) return NextResponse.json({ error: 'Key storage is not set up on this site.' }, { status: 503 });
  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    await updateSet(user.username, String(body.id ?? ''), body);
    return NextResponse.json({ sets: await listSets(user.username) }, { headers: NO_STORE });
  } catch (e) { return fail(e); }
}

export async function DELETE(req: NextRequest) {
  const user = await guard(req);
  if (user instanceof NextResponse) return user;
  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    await deleteSet(user.username, String(body.id ?? ''));
    return NextResponse.json({ sets: await listSets(user.username) }, { headers: NO_STORE });
  } catch (e) { return fail(e); }
}
