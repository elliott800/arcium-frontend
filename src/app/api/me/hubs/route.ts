import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/auth';
import { callApp, controller, type ControllerApp } from '@/lib/controller';

// GET -> the signed-in person's hubs, for the workspace's set-up prompt:
//   { admin, controller: {devices}, datahub: {ok, device?}, discordhub: {ok, device?, servers?, reason?}, error? }
// Their hubs run in the Arcium controller on their own machines (desktop app). The Data Hub counts once one of
// their controllers runs it; the Discord Hub once its bot is in a Discord server (discordhub.linked).
// Admins are not prompted: Arcium's own hubs run on the server (/discordhub, /datahub/status).

const safe = (name: string) => name.trim().replace(/[^A-Za-z0-9_-]+/g, '_');   // the controller's user id (bus.safe)

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;
  if (user.role === 'admin') return NextResponse.json({ admin: true });
  const me = safe(user.username);
  try {
    const apps = (await controller<ControllerApp[]>('apps')).filter(a => a.user === me);
    const devices = new Set(apps.map(a => a.device)).size;
    const dh = apps.find(a => a.app === 'datahub' && a.workloads.some(w => w.state === 'running'))
            ?? apps.find(a => a.app === 'datahub');
    const datahub = { ok: !!dh && dh.workloads.some(w => w.state === 'running'), device: dh?.device };
    let discordhub: { ok: boolean; device?: string; servers?: { id: string; name: string }[]; reason?: string } = { ok: false };
    for (const d of apps.filter(a => a.app === 'discordhub')) {
      const r = await callApp(d.user, d.device, 'discordhub', 'linked', {}, 45_000).catch(e => ({ ok: false, error: String(e) }));
      const res = (r as { result?: { linked: boolean; servers?: { id: string; name: string }[]; reason?: string } }).result;
      discordhub = { ok: !!res?.linked, device: d.device, servers: res?.servers, reason: res?.reason ?? (r as { error?: string }).error };
      if (discordhub.ok) break;
    }
    return NextResponse.json({ admin: false, controller: { devices }, datahub, discordhub });
  } catch {
    return NextResponse.json({ admin: false, controller: { devices: 0 }, datahub: { ok: false }, discordhub: { ok: false },
                               error: 'Could not reach the Arcium controller service. Try again later.' });
  }
}
