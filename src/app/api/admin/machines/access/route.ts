// API (admin): which accounts may use which controller machine (Control panel > Machines > Access).
// The owner uses every machine; another account sees and commands only the machines granted to it here.

import { type NextRequest, NextResponse } from 'next/server';
import { getDb, listMachineAccess, setMachineAccess } from '@/lib/db';
import { requireAdmin } from '@/lib/auth';

// GET -> { machines: [name], users: [{ username, email }], grants: [{ machine_name, username, granted_by, granted_at }] }
export async function GET(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (admin instanceof NextResponse) return admin;
  const db = getDb();
  const machines = (await db.prepare(`SELECT machine_name FROM machines WHERE NOT backend ORDER BY machine_name`).all() as { machine_name: string }[])
    .map(m => m.machine_name);
  const users = await db.prepare(`SELECT username, username_email AS email FROM users WHERE role IS DISTINCT FROM 'admin' ORDER BY username`).all();
  return NextResponse.json({ machines, users, grants: await listMachineAccess() });
}

// POST { machine_name, username, on } -> { ok }   grants (on: true) or takes away (on: false) one account's access
export async function POST(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (admin instanceof NextResponse) return admin;
  const body = await req.json().catch(() => ({}));
  const machine = String(body.machine_name ?? '').trim();
  const username = String(body.username ?? '').trim();
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(machine)) return NextResponse.json({ error: 'machine_name required' }, { status: 400 });
  if (!username) return NextResponse.json({ error: 'username required' }, { status: 400 });
  const db = getDb();
  if (!await db.prepare(`SELECT 1 FROM machines WHERE machine_name = ?`).get(machine)) {
    return NextResponse.json({ error: 'machine not found' }, { status: 404 });
  }
  if (body.on !== false && !await db.prepare(`SELECT 1 FROM users WHERE username = ?`).get(username)) {
    return NextResponse.json({ error: 'account not found' }, { status: 404 });
  }
  await setMachineAccess(machine, username, body.on !== false, admin.username);
  return NextResponse.json({ ok: true });
}
