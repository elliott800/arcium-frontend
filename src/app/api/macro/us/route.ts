// The US macro dashboard's data for the /hq "US Macro" app: the readings, the factor table and the dashboard charts
// from the Data Hub API's macro analytics (GET /v1/macro/data at DATAHUB_API_URL, as the site with MIDEND_SECRET).
// Any signed-in user, demo users included. Data only (names, units, levels, points): none of the owner's writing.
// Points are clipped to the last `years` (default 10, `max` for all).
// Speed: building the data takes the Data Hub API a few seconds, so nobody waits for it. The last copy is served at
// once; when it is older than FRESH_MS it is rebuilt in the background (one rebuild at a time), and while anyone has
// used the dashboard in the last hour a timer keeps it rebuilt every FRESH_MS. Only the very first request waits.

import { type NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';

const IDS = 'readings,factors,dashboard';
const FRESH_MS = 2 * 60_000;
const KEEP_WARM_MS = 60 * 60_000;
const YEAR_MS = 365.25 * 86_400_000;
let cache: { at: number; body: MacroBody } | null = null;
let rebuilding: Promise<MacroBody> | null = null;
let lastUsed = 0;
let timer: ReturnType<typeof setInterval> | null = null;

type Pt = [number, number];
interface MacroBody { asof?: string; items?: Record<string, Record<string, unknown>> }

function rebuild(): Promise<MacroBody> {
  rebuilding ??= (async () => {
    try {
      const base = (process.env.DATAHUB_API_URL ?? '').replace(/\/+$/, '');
      if (!base) throw new Error('The Data Hub API is not configured here (DATAHUB_API_URL).');
      const r = await fetch(`${base}/v1/macro/data?ids=${IDS}`, {
        headers: { 'X-Midend-Key': process.env.MIDEND_SECRET ?? '' }, cache: 'no-store',
      });
      if (!r.ok) throw new Error(`The Data Hub API answered ${r.status}.`);
      const body = await r.json() as MacroBody;
      cache = { at: Date.now(), body };
      return body;
    } finally {
      rebuilding = null;
    }
  })();
  return rebuilding;
}

function keepWarm() {
  lastUsed = Date.now();
  timer ??= setInterval(() => {
    if (Date.now() - lastUsed > KEEP_WARM_MS) { clearInterval(timer!); timer = null; return; }
    rebuild().catch(() => { /* keep serving the last copy */ });
  }, FRESH_MS);
}

async function load(): Promise<MacroBody> {
  keepWarm();
  if (!cache) return rebuild();
  if (Date.now() - cache.at > FRESH_MS) rebuild().catch(() => { /* keep serving the last copy */ });
  return cache.body;
}

// every `points` array inside the items, cut to points at or after `from`
function clip<T>(o: T, from: number | null): T {
  if (from === null) return o;
  if (Array.isArray(o)) return o.map(x => clip(x, from)) as T;
  if (o && typeof o === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      out[k] = k === 'points' && Array.isArray(v) ? (v as Pt[]).filter(p => p[0] >= from) : clip(v, from);
    }
    return out as T;
  }
  return o;
}

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;
  const y = req.nextUrl.searchParams.get('years') ?? '10';
  const years = y === 'max' ? null : Math.min(80, Math.max(1, Number(y) || 10));
  try {
    const body = await load();
    const from = years === null ? null : Date.now() - years * YEAR_MS;
    const items = body.items ?? {};
    return NextResponse.json({ asof: body.asof ?? null, years: years ?? 'max',
      readings: items.readings ?? null, factors: clip(items.factors ?? null, from), dashboard: clip(items.dashboard ?? null, from) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
