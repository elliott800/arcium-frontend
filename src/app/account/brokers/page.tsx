// Page: /account/brokers, Brokerage accounts (from the username menu in /hq). The signed-in person's broker API sets:
// broker, environment, API key and account IDs. Keys are write-only: the page shows the last 4 characters only.

import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, userFromToken } from '@/lib/auth';
import BrokerSets from './BrokerSets';

export const metadata: Metadata = { title: 'Brokerage accounts' };
export const dynamic = 'force-dynamic';

export default async function BrokeragePage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const who = await userFromToken(token);
  if (!who) redirect('/?next=%2Faccount%2Fbrokers');
  return <BrokerSets username={who.username} />;
}
