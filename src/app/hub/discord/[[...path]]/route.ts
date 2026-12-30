import type { NextRequest } from 'next/server';
import { forward, ownerOnly } from '@/lib/hub-proxy';

// The Discord Hub's own pages (tips, channels) and their API, on this app under /hub/discord (src/lib/hub-proxy.ts).
export const dynamic = 'force-dynamic';
const PREFIX = '/hub/discord';

async function handle(req: NextRequest, { params }: { params: Promise<{ path?: string[] }> }) {
  const denied = await ownerOnly(req);
  if (denied) return denied;
  const token = process.env.DISCORDHUB_ADMIN_TOKEN;
  if (!token) return Response.json({ error: 'DISCORDHUB_ADMIN_TOKEN is not set' }, { status: 503 });
  const { path = [] } = await params;
  const rest = '/' + path.map(encodeURIComponent).join('/');
  return forward(req, process.env.DISCORDHUB_ADMIN_URL ?? 'http://discordhub-admin:3003', rest === '/' ? '/admin' : rest,
                 { Authorization: `Bearer ${token}`, 'X-Forwarded-Prefix': PREFIX });
}

export { handle as GET, handle as POST, handle as PUT, handle as DELETE };
