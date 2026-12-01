// The macro dashboard's data for the /hq "Macro" app: one nation's charts and factor table, and the global crisis flags
// grid (every nation's flags, the Macro_Workbook Flags sheet) and the crisis news feed (every nation's crisis headlines
// of the last 48 hours) and the business-cycle phase benchmarks (sector-rotation: each phase's volatility-weighted
// index of its sector funds, weekly), from the Data Hub API's macro analytics
// (GET /v1/macro/data at DATAHUB_API_URL, as the site with MIDEND_SECRET).
// ?nation=US (default) uses the owner's US dashboard and factors; any other code the generated view for that economy.
// Any signed-in user, demo users included. Data only (names, units, levels, points): none of the owner's writing.
// Points are clipped to the last `years` (default 10, `max` for all).
// Speed: building the data takes the Data Hub API a few seconds, so nobody waits for it. The last copy of each nation
// is served at once; when it is older than FRESH_MS it is rebuilt in the background (one rebuild per nation at a time),
// and while a nation has been asked for in the last hour a timer keeps it rebuilt every FRESH_MS. Only the very first
// request for a nation waits.

import { type NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';

const FRESH_MS = 2 * 60_000;
const KEEP_WARM_MS = 60 * 60_000;
const YEAR_MS = 365.25 * 86_400_000;
const NATION = /^[A-Z]{2,8}$/;

type Pt = [number, number];
interface MacroBody { asof?: string; items?: Record<string, Record<string, unknown>>; assets?: Record<string, { points?: Pt[] }> }
// the Cycle tab's cross-asset chart: stocks, high yield, commodities and the dollar
const ASSETS = [['SPY', 'Stocks SPY'], ['JNK', 'High yield JNK'], ['DBC', 'Commodities DBC'], ['UUP', 'Dollar UUP']] as const;
interface Slot { at: number; body: MacroBody | null; rebuilding: Promise<MacroBody> | null; lastUsed: number }
const slots = new Map<string, Slot>();
let timer: ReturnType<typeof setInterval> | null = null;

const idsFor = (nation: string) =>
  (nation === 'US' ? 'factors,dashboard,flags,news,sector-rotation' : `country.${nation},flags,news,sector-rotation`);
const PHASE = /^Phase [1-4]$/;

interface PhaseData { phases?: { phase: string; etfs: string[]; missing: string[] }[]; index_lines?: Record<string, Pt[]> }
// Phase 1 to 4, each its volatility-weighted index (the Cycle tab rebases them to 100 at the window's start)
const WEEK_MS = 7 * 86_400_000;
// the change over `ms` up to the last point, from the whole series (so the window picked never hides it)
function changeOver(pts: Pt[], ms: number): number | null {
  if (pts.length < 2) return null;
  const last = pts[pts.length - 1];
  for (let i = pts.length - 1; i >= 0; i--) if (pts[i][0] <= last[0] - ms) return last[1] / pts[i][1] - 1;
  return null;
}

function cycleOf(item: unknown, from: number | null) {
  const d = (item as { data?: PhaseData } | undefined)?.data;
  if (!d?.phases) return null;
  const idx = d.index_lines ?? {};
  return {
    phases: d.phases.filter(p => PHASE.test(p.phase)).map(p => ({
      phase: p.phase, etfs: p.etfs, missing: p.missing,
      points: from === null ? (idx[p.phase] ?? []) : clipPoints(idx[p.phase] ?? [], from),
      change13: changeOver(idx[p.phase] ?? [], 13 * WEEK_MS), change52: changeOver(idx[p.phase] ?? [], 52 * WEEK_MS),
    })),
  };
}

function slot(nation: string): Slot {
  let s = slots.get(nation);
  if (!s) { s = { at: 0, body: null, rebuilding: null, lastUsed: 0 }; slots.set(nation, s); }
  return s;
}

function rebuild(nation: string): Promise<MacroBody> {
  const s = slot(nation);
  s.rebuilding ??= (async () => {
    try {
      const base = (process.env.DATAHUB_API_URL ?? '').replace(/\/+$/, '');
      if (!base) throw new Error('The Data Hub API is not configured here (DATAHUB_API_URL).');
      const r = await fetch(`${base}/v1/macro/data?ids=${idsFor(nation)}`, {
        headers: { 'X-Midend-Key': process.env.MIDEND_SECRET ?? '' }, cache: 'no-store',
      });
      if (!r.ok) throw new Error(`The Data Hub API answered ${r.status}.`);
      const body = await r.json() as MacroBody;
      const pr = await fetch(`${base}/v1/points?parts=${ASSETS.map(([t]) => `price:${t}`).join(',')}`, {
        headers: { 'X-Midend-Key': process.env.MIDEND_SECRET ?? '' }, cache: 'no-store',
      }).catch(() => null);
      body.assets = pr?.ok ? ((await pr.json()) as { points?: MacroBody['assets'] }).points ?? {} : s.body?.assets ?? {};
      s.at = Date.now(); s.body = body;
      return body;
    } finally {
      s.rebuilding = null;
    }
  })();
  return s.rebuilding;
}

function keepWarm(nation: string) {
  slot(nation).lastUsed = Date.now();
  timer ??= setInterval(() => {
    let any = false;
    for (const [n, s] of slots) {
      if (Date.now() - s.lastUsed > KEEP_WARM_MS) continue;
      any = true;
      rebuild(n).catch(() => { /* keep serving the last copy */ });
    }
    if (!any) { clearInterval(timer!); timer = null; }
  }, FRESH_MS);
}

async function load(nation: string): Promise<MacroBody> {
  keepWarm(nation);
  const s = slot(nation);
  if (!s.body) return rebuild(nation);
  if (Date.now() - s.at > FRESH_MS) rebuild(nation).catch(() => { /* keep serving the last copy */ });
  return s.body;
}

// a series cut to points at or after `from`; the value in force at `from` (the last earlier point) is carried to it, so a
// series that last changed before the window (a rating unchanged for decades) still shows
function clipPoints(pts: Pt[], from: number): Pt[] {
  const i = pts.findIndex(p => p[0] >= from);
  if (i === 0) return pts;
  if (i === -1) return [];                   // nothing since: stale, not drawn as if current
  return [[from, pts[i - 1][1]], ...pts.slice(i)];
}

// every `points` array inside the items, cut to the window from `from`
function clip<T>(o: T, from: number | null): T {
  if (from === null) return o;
  if (Array.isArray(o)) return o.map(x => clip(x, from)) as T;
  if (o && typeof o === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      out[k] = k === 'points' && Array.isArray(v) ? clipPoints(v as Pt[], from) : clip(v, from);
    }
    return out as T;
  }
  return o;
}

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;
  const y = req.nextUrl.searchParams.get('years') ?? '10';
  // any span down to about a week (a custom lookback in weeks or months sends a fraction of a year)
  const years = y === 'max' ? null : Math.min(80, Math.max(0.015, Number(y) || 10));
  const nation = (req.nextUrl.searchParams.get('nation') ?? 'US').toUpperCase();
  if (!NATION.test(nation)) return NextResponse.json({ error: 'Unknown nation.' }, { status: 400 });
  try {
    const body = await load(nation);
    const from = years === null ? null : Date.now() - years * YEAR_MS;
    const items = body.items ?? {};
    const country = items[`country.${nation}`] as { charts?: unknown; factors?: unknown; name?: string } | undefined;
    const flags = (items.flags ?? null) as { nations?: unknown } | null;
    return NextResponse.json({
      asof: body.asof ?? null, years: years ?? 'max', nation, nations: flags?.nations ?? [],
      factors: clip((nation === 'US' ? items.factors : country?.factors) ?? null, from),
      dashboard: clip((nation === 'US' ? items.dashboard : country?.charts) ?? null, from),
      flags, news: items.news ?? null, cycle: cycleOf(items['sector-rotation'], from),
      assets: ASSETS.map(([t, name]) => {
        const pts = body.assets?.[`price:${t}`]?.points ?? [];
        return { symbol: t, name, points: from === null ? pts : clipPoints(pts, from),
          change13: changeOver(pts, 13 * WEEK_MS), change52: changeOver(pts, 52 * WEEK_MS) };
      }),
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
