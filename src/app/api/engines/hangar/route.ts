import { type NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { cleanConfig, deleteHangar, deleteHangarGroup, listHangar, pairName, saveHangar } from '@/lib/engines';

// The Engine Hangar: named, saved engine configurations (portfolio + models) to load onto any silo's engine.
//   GET                                   -> { engines: [{ name, silo_key, engine_kind, config, created_at, updated_at }] }
//   POST { name, config: {...} }          -> save (or replace) under the name
//   DELETE ?name=                         -> remove it
export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;
  return NextResponse.json({ engines: await listHangar(user.username) }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: NextRequest) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;
  const body = await req.json().catch(() => ({}));
  const name = String(body.name ?? '').trim();
  if (!/^[\w .:\-&()/+#]{1,60}$/.test(name)) return NextResponse.json({ error: 'A name: letters, numbers, spaces and . : - & ( ) / + # (up to 60).' }, { status: 400 });
  if (body.pair) {
    // + in the hangar: one engine is a pair, a simulated and a live engine on the same silo
    if (name.length > 53) return NextResponse.json({ error: 'A name of up to 53 characters.' }, { status: 400 });
    const existing = await listHangar(user.username);
    if (existing.some(e => (e.engine_group ?? e.name) === name || e.name === pairName(name, 'sim') || e.name === pairName(name, 'live')))
      return NextResponse.json({ error: `An engine named "${name}" already exists.` }, { status: 409 });
    for (const kind of ['sim', 'live'] as const) {
      const c = cleanConfig({ ...(body.config ?? {}), engine_kind: kind, settings: kind === 'sim' ? body.config?.settings : undefined });
      if (typeof c === 'string') return NextResponse.json({ error: c }, { status: 400 });
      await saveHangar(user.username, pairName(name, kind), c, name);
    }
    return NextResponse.json({ ok: true, engines: await listHangar(user.username) });
  }
  const c = cleanConfig(body.config ?? {});
  if (typeof c === 'string') return NextResponse.json({ error: c }, { status: 400 });
  await saveHangar(user.username, name, c);
  return NextResponse.json({ ok: true, engines: await listHangar(user.username) });
}

export async function DELETE(req: NextRequest) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;
  const group = (req.nextUrl.searchParams.get('group') ?? '').trim();
  if (group) {
    const n = await deleteHangarGroup(user.username, group);
    return n ? NextResponse.json({ ok: true, removed: n }) : NextResponse.json({ error: 'not found' }, { status: 404 });
  }
  const name = (req.nextUrl.searchParams.get('name') ?? '').trim();
  if (!name) return NextResponse.json({ error: 'name required' }, { status: 400 });
  return (await deleteHangar(user.username, name)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'not found' }, { status: 404 });
}
