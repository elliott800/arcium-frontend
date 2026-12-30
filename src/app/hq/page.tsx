// Page: /hq, the workspace of the new Arcium frontend and the first page after signing in (/hq?start=1 opens the
// person's default workspace: Home until they tick another). Signed-in only, demo users included. The old workspace
// at /w and its shell in src/shell/ are kept for now, untouched. The workspace manager itself is ./Workspace.tsx.

import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, accountFromToken, userFromToken } from '@/lib/auth';
import { getUserPreferences } from '@/lib/db';
import { displayName } from '@/lib/profile';
import Workspace from './Workspace';

export const metadata: Metadata = { title: 'Workspace' };
export const dynamic = 'force-dynamic';

export default async function Hq() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  // a portal user or a demo session (userFromToken), or an account not yet granted the portal (accountFromToken)
  const who = (await userFromToken(token)) ?? (await accountFromToken(token));
  if (!who) redirect('/?next=%2Fhq');
  const name = (await displayName(who.user_id, who.username)) || who.username;
  const prefs = await getUserPreferences(who.username).catch(() => ({} as Record<string, unknown>));
  return <Workspace name={name} initial={prefs.hq} />;
}
