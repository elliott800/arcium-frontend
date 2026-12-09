import { NextResponse, type NextRequest } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { appInstances, callApp } from '@/lib/controller';

// The Discord Hub panel's server side: it reaches the Discord Hub app inside the Arcium controller.
//   GET                                   every device running the Discord Hub app, with its status
//   POST {user, device, fn, args}         one of the app's functions (FUNCTIONS only)
const FUNCTIONS = new Set(['status', 'start', 'stop', 'restart', 'logs', 'channels', 'post', 'blasts']);

export async function GET(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (admin instanceof NextResponse) return admin;
  try {
    const instances = await appInstances('discordhub');
    const withStatus = await Promise.all(instances.map(async i => {
      const s: { ok: boolean; result?: unknown; error?: string } =
        await callApp(i.user, i.device, 'discordhub', 'status', {}, 20_000).catch(e => ({ ok: false, error: String(e) }));
      return { ...i, status: s.ok ? s.result : null, error: s.ok ? undefined : s.error };
    }));
    return NextResponse.json({ instances: withStatus });
  } catch (e) {
    return NextResponse.json({ error: `Controller unreachable: ${(e as Error).message}` }, { status: 502 });
  }
}

export async function POST(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (admin instanceof NextResponse) return admin;
  const b = await req.json().catch(() => ({})) as { user?: string; device?: string; fn?: string; args?: Record<string, unknown> };
  if (!b.user || !b.device || !b.fn || !FUNCTIONS.has(b.fn)) {
    return NextResponse.json({ error: 'user, device and a known fn are required' }, { status: 400 });
  }
  try {
    return NextResponse.json(await callApp(b.user, b.device, 'discordhub', b.fn, b.args ?? {}));
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 502 });
  }
}
