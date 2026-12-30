import type { NextRequest } from 'next/server';
import { forward, ownerOnly } from '@/lib/hub-proxy';

// The Data Hub services' watchdog (datahub/hub_server.py GET /status), on this app at /hub/data/status, owner only.
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const denied = await ownerOnly(req);
  if (denied) return denied;
  return forward(req, process.env.DATAHUB_WEB_URL ?? 'http://datahub-web:18091', '/status');
}
