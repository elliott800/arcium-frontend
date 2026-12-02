import { type NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { cleanConfig, getEngineConfig, putEngineConfig } from '@/lib/engines';

// An engine's portfolio and models, saved on the site at once (the portal then sends the laptop the change).
//   GET ?silo_key=&kind=sim|live   -> { config | null }
//   PUT { silo_key, engine_kind, portfolio_name, instruments: [..], models: { [instrument | '*']: model } } -> { config }
export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;
  const silo = req.nextUrl.searchParams.get('silo_key') ?? '';
  const kind = req.nextUrl.searchParams.get('kind') === 'live' ? 'live' : 'sim';
  if (!silo) return NextResponse.json({ error: 'silo_key required' }, { status: 400 });
  return NextResponse.json({ config: await getEngineConfig(user.username, silo, kind) }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function PUT(req: NextRequest) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;
  const c = cleanConfig(await req.json().catch(() => ({})));
  if (typeof c === 'string') return NextResponse.json({ error: c }, { status: 400 });
  return NextResponse.json({ config: await putEngineConfig(user.username, c) });
}
