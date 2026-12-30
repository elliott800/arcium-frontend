// The hub GUIs (midend: discordhub/admin_server.py, datahub/hub_server.py) served on this app, owner only, by a private
// proxy to their containers. The browser never reaches a hub directly; the hubs need no subdomain.
//   /hub/discord/...   -> DISCORDHUB_ADMIN_URL (http://discordhub-admin:3003), signed with DISCORDHUB_ADMIN_TOKEN (the
//                         hub's ADMIN_API_TOKEN) and X-Forwarded-Prefix, so its pages and links live under /hub/discord
//   /hub/data/status   -> DATAHUB_WEB_URL (http://datahub-web:18091) /status: the services' watchdog
import { NextResponse, type NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth';

const PASS_HEADERS = ['content-type', 'cache-control', 'content-security-policy', 'x-content-type-options',
                      'x-frame-options', 'referrer-policy', 'location'];

/** The signed-in owner, or the response to send instead (sign-in for a page, 401/403 for anything else). */
export async function ownerOnly(req: NextRequest): Promise<NextResponse | null> {
  const user = await getSessionUser(req);
  const page = req.method === 'GET' && (req.headers.get('accept') ?? '').includes('text/html');
  if (!user) {
    return page ? NextResponse.redirect(new URL(`/?next=${encodeURIComponent(req.nextUrl.pathname)}`, req.url))
                : NextResponse.json({ error: 'Not signed in.' }, { status: 401 });
  }
  if (user.role !== 'admin') {
    return page ? NextResponse.redirect(new URL('/hq', req.url)) : NextResponse.json({ error: 'Owner only.' }, { status: 403 });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {          // the hub's own CSRF rule, checked here: same origin only
    const origin = req.headers.get('origin');
    if (origin && new URL(origin).host !== req.headers.get('host')) {
      return NextResponse.json({ error: 'cross-origin request' }, { status: 403 });
    }
  }
  return null;
}

export async function forward(req: NextRequest, base: string, path: string, headers: Record<string, string> = {}) {
  const url = `${base.replace(/\/$/, '')}${path}${req.nextUrl.search}`;
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer();
  let res: Response;
  try {
    res = await fetch(url, {
      method: req.method, body, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(120_000),
      headers: { ...(req.headers.get('content-type') ? { 'Content-Type': req.headers.get('content-type')! } : {}), ...headers },
    });
  } catch {
    return NextResponse.json({ error: 'The hub is not reachable right now.' }, { status: 502 });
  }
  const out = new NextResponse(res.body, { status: res.status });
  for (const h of PASS_HEADERS) {
    const v = res.headers.get(h);
    if (v) out.headers.set(h, v);
  }
  return out;
}
