// The Arcium controller (controller.arciumsignals.com, container arcium-main) from this site's server.
// Admin routes only: they live on the controller's internal port, never on the public address.
//   ARCIUM_CONTROLLER_URL          http://arcium-main:8780 on net-arcium-main (or http://127.0.0.1:9230 on the host)
//   ARCIUM_CONTROLLER_ADMIN_TOKEN  main.admin_token from the controller's home/apps.json
// Never import this in a client component: the token stays on the server.

export interface ControllerApp {
  app: string; user: string; device: string; version: string; at: string;
  functions: string[]; workloads: { workload: string; state: string; pid: number | null; started?: string;
    restarts?: number; cpu?: number; rss_mb?: number }[];
}

const BASE = (process.env.ARCIUM_CONTROLLER_URL ?? 'http://arcium-main:8780').replace(/\/$/, '');

export async function controller<T = unknown>(path: string, body?: unknown, timeoutMs = 60_000): Promise<T> {
  const token = process.env.ARCIUM_CONTROLLER_ADMIN_TOKEN;
  if (!token) throw new Error('ARCIUM_CONTROLLER_ADMIN_TOKEN is not set');
  const res = await fetch(`${BASE}/admin/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `controller ${res.status}`);
  return data as T;
}

/** Every running instance of one app across the devices the controller sees. */
export async function appInstances(app: string): Promise<ControllerApp[]> {
  const all = await controller<ControllerApp[]>('apps');
  return all.filter(a => a.app === app);
}

/** Call an app's runtime function on one device. */
export function callApp(user: string, device: string, app: string, fn: string, args: Record<string, unknown> = {},
                        timeoutMs = 120_000) {
  return controller<{ ok: boolean; result?: unknown; error?: string }>('call',
    { user, device, app, fn, args, timeout: Math.round(timeoutMs / 1000) }, timeoutMs + 5_000);
}
