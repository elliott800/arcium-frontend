import { NextResponse, type NextRequest } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { appInstances, callApp } from '@/lib/controller';

// The Data Hub status page's server side: the Data Hub app inside the Arcium controller.
//   GET                               every device running the Data Hub app, with its workloads and the hub's own status
//   POST {user, device, fn, args}     one of the app's functions (FUNCTIONS only)
const FUNCTIONS = new Set(['status', 'hub_status', 'hub_service', 'start', 'stop', 'restart', 'logs']);

export async function GET(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (admin instanceof NextResponse) return admin;
  try {
    const instances = await appInstances('datahub');
    const withStatus = await Promise.all(instances.map(async i => {
      const h: { ok: boolean; result?: unknown; error?: string } =
        await callApp(i.user, i.device, 'datahub', 'hub_status', {}, 30_000).catch(e => ({ ok: false, error: String(e) }));
      return { ...i, hub: h.ok ? h.result : null, error: h.ok ? undefined : h.error };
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
    return NextResponse.json(await callApp(b.user, b.device, 'datahub', b.fn, b.args ?? {}));
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 502 });
  }
}
