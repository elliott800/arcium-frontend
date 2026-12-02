import { type NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { getUserModelFavorites, saveUserModelFavorites, updateUserModelFavoriteList } from '@/lib/db';

// The model tracker's lists (the user's model favourites, users.model_favorites_json).
//   GET                                     -> { favorites: { [list]: model rows } }
//   POST { list, row, action: add|remove }  -> one model into or out of one list
//   PUT  { favorites }                      -> the whole set (rename, delete a list, remove several)
export const dynamic = 'force-dynamic';

const LIST = /^[\w .:\-&()/+#]{1,40}$/;

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;
  return NextResponse.json({ favorites: await getUserModelFavorites(user.username) }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: NextRequest) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;
  const { list, row, action } = await req.json().catch(() => ({}));
  const name = String(list ?? 'favorites').trim() || 'favorites';
  if (!LIST.test(name)) return NextResponse.json({ error: 'A list name: letters, numbers, spaces and . : - & ( ) / + # (up to 40).' }, { status: 400 });
  if (action !== 'add' && action !== 'remove') return NextResponse.json({ error: 'action must be add or remove' }, { status: 400 });
  if (action === 'add' && (!row || typeof row !== 'object')) return NextResponse.json({ error: 'row required' }, { status: 400 });
  await updateUserModelFavoriteList(user.username, name, row ?? {}, action);
  return NextResponse.json({ favorites: await getUserModelFavorites(user.username) });
}

export async function PUT(req: NextRequest) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;
  const { favorites } = await req.json().catch(() => ({}));
  if (!favorites || typeof favorites !== 'object' || Array.isArray(favorites)) return NextResponse.json({ error: 'favorites required' }, { status: 400 });
  const clean: Record<string, unknown[]> = {};
  for (const [k, v] of Object.entries(favorites as Record<string, unknown>)) {
    if (!LIST.test(k) || !Array.isArray(v)) continue;
    clean[k] = v.filter(r => r && typeof r === 'object').slice(0, 2000);
  }
  if (JSON.stringify(clean).length > 2_000_000) return NextResponse.json({ error: 'Too many models in the lists.' }, { status: 413 });
  await saveUserModelFavorites(user.username, clean);
  return NextResponse.json({ favorites: await getUserModelFavorites(user.username) });
}
