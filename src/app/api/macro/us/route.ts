// The macro dashboard's data for the /hq "Macro" app: one nation's charts and factor table, and the global crisis flags
// grid (every nation's flags, the Macro_Workbook Flags sheet) and the crisis news feed (every nation's crisis headlines
// of the last 48 hours) and the business-cycle phase benchmarks (sector-rotation: each phase's volatility-weighted
// index of its sector funds, weekly), from the Data Hub API's macro analytics
// (GET /v1/macro/data at DATAHUB_API_URL, as the site with MIDEND_SECRET).
// ?nation=US (default) uses the owner's US dashboard and factors; any other code the generated view for that economy.
// Any signed-in user, demo users included. Data only (names, units, levels, points): none of the owner's writing.
// Points are clipped to the last `years` (default 10, `max` for all) and thinned to at most MAX_POINTS a series.
// ?view=charts|factors|cycle: each tab asks only for the data it shows.
// Speed: every Data Hub item (the US dashboard, factors, each nation's view, the flags, the news, the phase benchmarks,
// the Cycle tab's prices) is cached once, shared by every nation and view, and saved to disk; a saved copy is served at
// once and refreshed in the background when older than FRESH_MS. After a server start every nation's view is saved
// ahead, so picking a nation does not wait.

import { type NextRequest, NextResponse } from 'next/server';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { requireUser } from '@/lib/auth';

const FRESH_MS = 3 * 60_000;
const KEEP_WARM_MS = 24 * 60 * 60_000;
const YEAR_MS = 365.25 * 86_400_000;
const NATION = /^[A-Z]{2,8}$/;

type Pt = [number, number];
interface MacroBody {
  asof?: string; items?: Record<string, Record<string, unknown>>; assets?: Record<string, { points?: Pt[] }>;
  seasonals?: unknown; sectors?: unknown;     // worked out once per rebuild
}
// the Cycle tab's seasonals: each instrument's year so far against its seasonal year (charts with a 2-sigma band and a
// monthly table), and the sector funds' monthly seasonals (tables only)
const SEASONALS = [
  ['Airlines', [['AAL', 'American Airlines'], ['DAL', 'Delta Air Lines'], ['UAL', 'United Airlines']]],
  ['Cruise lines', [['CCL', 'Carnival'], ['RCL', 'Royal Caribbean'], ['NCLH', 'Norwegian Cruise Line']]],
  ['Energy and metals', [['CL=F', 'Crude oil (WTI)'], ['NG=F', 'Natural gas'], ['RB=F', 'Gasoline (RBOB)'],
    ['HO=F', 'Heating oil'], ['HG=F', 'Copper']]],
] as const;
const SECTORS = [['SPY', 'S&P 500'], ['XLY', 'Consumer discretionary'], ['XLK', 'Technology'], ['XLC', 'Communication'],
  ['XLF', 'Financials'], ['XLI', 'Industrials'], ['XLB', 'Materials'], ['XLE', 'Energy'], ['XLRE', 'Real estate'],
  ['XLU', 'Utilities'], ['XLV', 'Health care'], ['XLP', 'Consumer staples']] as const;
const SEASONAL_SYMBOLS = [...SEASONALS.flatMap(([, xs]) => xs.map(([s]) => s)), ...SECTORS.map(([s]) => s)];

interface MonthStat { up: number; mean: number; std: number; min: number; max: number; n: number }
// Monthly stats over every completed year (the seasonals bot's method): for each calendar month the share of up years,
// the average, standard deviation, lowest and highest return
function monthStats(pts: Pt[]): { stats: MonthStat[]; year: number; ends: Map<string, Pt> } | null {
  if (pts.length < 300) return null;
  const year = new Date(pts[pts.length - 1][0]).getUTCFullYear();
  const ends = new Map<string, Pt>();                // year-month -> that month's last close
  for (const p of pts) { const d = new Date(p[0]); ends.set(`${d.getUTCFullYear()}-${d.getUTCMonth()}`, p); }
  const keys = [...ends.keys()];
  const by: number[][] = Array.from({ length: 12 }, () => []);
  for (let i = 1; i < keys.length; i++) {
    const [y, mo] = keys[i].split('-').map(Number);
    if (y >= year) continue;                         // completed years only
    by[mo].push(ends.get(keys[i])![1] / ends.get(keys[i - 1])![1] - 1);
  }
  if (by.some(r => r.length < 2)) return null;
  const stats = by.map(r => {
    const mean = r.reduce((a, b) => a + b, 0) / r.length;
    const std = Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1));
    return { up: r.filter(x => x > 0).length / r.length, mean, std, min: Math.min(...r), max: Math.max(...r), n: r.length };
  });
  return { stats, year, ends };
}

// Each month's average return with its 2-sigma band, and this year's return in each month so far (the current month to
// its latest close; months not reached are null)
function seasonalOf(pts: Pt[]) {
  const ms = monthStats(pts);
  if (!ms) return null;
  const { stats, year, ends } = ms;
  const thisYear: (number | null)[] = stats.map((_, mo) => {
    const end = ends.get(`${year}-${mo}`), prev = ends.get(mo === 0 ? `${year - 1}-11` : `${year}-${mo - 1}`);
    return end && prev ? end[1] / prev[1] - 1 : null;
  });
  const lastMonth = new Date(pts[pts.length - 1][0]).getUTCMonth();
  const now = new Date();
  // the month still running (to date); -1 once the latest close is in an earlier month than today's
  const partial = lastMonth === now.getUTCMonth() && year === now.getUTCFullYear() ? lastMonth : -1;
  const done = thisYear.filter((v): v is number => v !== null);
  return {
    years: stats[0].n, months: stats, thisYear, partial,
    ytd: done.length ? done.reduce((a, r) => a * (1 + r), 1) - 1 : null,
    avgYtd: stats.slice(0, lastMonth + 1).reduce((a, s) => a * (1 + s.mean), 1) - 1,
  };
}

// the Cycle tab's cross-asset chart: stocks, high yield, commodities and the dollar
const ASSETS = [['SPY', 'Stocks SPY'], ['JNK', 'High yield JNK'], ['DBC', 'Commodities DBC'], ['UUP', 'Dollar UUP']] as const;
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

// ── the cache: one entry per Data Hub item, shared by every nation and view, kept in memory and saved to disk ──
// A request reads only the items its view needs. A saved copy is served at once (also after a restart or a deploy) and
// refreshed in the background once older than FRESH_MS; items asked for in the last KEEP_WARM_MS are kept refreshed.
interface Entry { at: number; has: boolean; data: unknown; rebuilding: Promise<unknown> | null; lastUsed: number }
const entries = new Map<string, Entry>();
let timer: ReturnType<typeof setInterval> | null = null;
let warmedAll = false;
const CACHE_DIR = process.env.MACRO_CACHE_DIR
  || (existsSync(join(process.cwd(), '..', 'persist')) ? join(process.cwd(), '..', 'persist', 'macro-cache')
    : join(tmpdir(), 'arcium-macro-cache'));
const cacheFile = (id: string) => join(CACHE_DIR, `${id.replace(/[^A-Za-z0-9._-]/g, '_')}.json`);

interface ItemData { asof: string | null; item: Record<string, unknown> | null }
interface PricesData { assets: Record<string, { points: Pt[] }>; seasonals: unknown; sectors: unknown }

async function fetchItem(id: string): Promise<ItemData | PricesData> {
  const base = (process.env.DATAHUB_API_URL ?? '').replace(/\/+$/, '');
  if (!base) throw new Error('The Data Hub API is not configured here (DATAHUB_API_URL).');
  const get = (path: string) => fetch(`${base}${path}`, {
    headers: { 'X-Midend-Key': process.env.MIDEND_SECRET ?? '' }, cache: 'no-store',
  });
  if (id === 'prices') {                 // the Cycle tab's prices, summarised once: seasonals, sector table, cross-asset
    const parts = [...ASSETS.map(([t]) => t), ...SEASONAL_SYMBOLS].map(t => `price:${encodeURIComponent(t)}`).join(',');
    const r = await get(`/v1/points?parts=${parts}`);
    if (!r.ok) throw new Error(`The Data Hub API answered ${r.status}.`);
    const pts = ((await r.json()) as { points?: Record<string, { points?: Pt[] }> }).points ?? {};
    const price = (t: string) => pts[`price:${t}`]?.points ?? [];
    return {
      assets: Object.fromEntries(ASSETS.map(([t]) => [t, { points: price(t) }])),
      seasonals: SEASONALS.map(([group, xs]) => ({
        group, items: xs.map(([t, name]) => ({ symbol: t, name, ...(seasonalOf(price(t)) ?? { pending: true }) })),
      })),
      sectors: SECTORS.map(([t, name]) => {
        const ms = monthStats(price(t));
        return { symbol: t, name, years: ms?.stats[0].n ?? null, months: ms?.stats ?? null };
      }),
    };
  }
  const r = await get(`/v1/macro/data?ids=${encodeURIComponent(id)}`);
  if (!r.ok) throw new Error(`The Data Hub API answered ${r.status}.`);
  const b = await r.json() as MacroBody;
  return { asof: b.asof ?? null, item: b.items?.[id] ?? null };
}

function entry(id: string): Entry {
  let e = entries.get(id);
  if (!e) { e = { at: 0, has: false, data: null, rebuilding: null, lastUsed: 0 }; entries.set(id, e); }
  return e;
}

function refresh(id: string): Promise<unknown> {
  const e = entry(id);
  e.rebuilding ??= (async () => {
    try {
      const d = await fetchItem(id);
      e.at = Date.now(); e.data = d; e.has = true;
      mkdir(CACHE_DIR, { recursive: true })
        .then(() => writeFile(cacheFile(id), JSON.stringify({ at: e.at, data: d })))
        .catch(() => { /* the memory copy still serves */ });
      return d;
    } finally {
      e.rebuilding = null;
    }
  })();
  return e.rebuilding;
}

async function item(id: string): Promise<unknown> {
  const e = entry(id);
  e.lastUsed = Date.now();
  keepWarm();
  if (!e.has) {                          // the copy saved on disk, if any
    try {
      const saved = JSON.parse(await readFile(cacheFile(id), 'utf8')) as { at: number; data: unknown };
      if (!e.has) { e.at = saved.at; e.data = saved.data; e.has = true; }
    } catch { /* none saved */ }
  }
  if (!e.has) return refresh(id);
  if (Date.now() - e.at > FRESH_MS) refresh(id).catch(() => { /* keep serving the last copy */ });
  return e.data;
}

function keepWarm() {
  timer ??= setInterval(() => {
    let any = false;
    for (const [id, e] of entries) {
      if (Date.now() - e.lastUsed > KEEP_WARM_MS) continue;
      any = true;
      if (Date.now() - e.at > FRESH_MS) refresh(id).catch(() => { /* keep serving the last copy */ });
    }
    if (!any) { clearInterval(timer!); timer = null; }
  }, FRESH_MS);
}

// once per server start: every nation's view saved ahead (one at a time, quietly), so picking a nation is instant
function warmNations(nations: { code: string }[]) {
  if (warmedAll) return;
  warmedAll = true;
  void (async () => {
    for (const n of nations) {
      const id = n.code === 'US' ? 'dashboard' : `country.${n.code}`;
      try { await item(id); entry(id).lastUsed = 0; } catch { /* tried again when asked for */ }
    }
  })();
}

// a series cut to points at or after `from`; the value in force at `from` (the last earlier point) is carried to it, so a
// series that last changed before the window (a rating unchanged for decades) still shows
function clipPoints(pts: Pt[], from: number): Pt[] {
  const i = pts.findIndex(p => p[0] >= from);
  if (i === 0) return pts;
  if (i === -1) return [];                   // nothing since: stale, not drawn as if current
  return [[from, pts[i - 1][1]], ...pts.slice(i)];
}

// at most MAX_POINTS points: the last point of each equal slice of time (a chart is ~600 pixels wide); the first and the
// latest points are always kept, so the end value and the stale check are unchanged
const MAX_POINTS = 500;
function thin(pts: Pt[]): Pt[] {
  if (pts.length <= MAX_POINTS) return pts;
  const t0 = pts[0][0], span = pts[pts.length - 1][0] - t0 || 1;
  const out: Pt[] = [pts[0]];
  let bucket = 0;
  for (let i = 1; i < pts.length; i++) {
    const b = Math.floor(((pts[i][0] - t0) / span) * (MAX_POINTS - 1));
    if (b === bucket && out.length > 1) out[out.length - 1] = pts[i];
    else { out.push(pts[i]); bucket = b; }
  }
  return out;
}
const window_ = (pts: Pt[], from: number | null) => thin(from === null ? pts : clipPoints(pts, from));

// every `points` array inside the items, cut to the window from `from` and thinned
function clip<T>(o: T, from: number | null): T {
  if (Array.isArray(o)) return o.map(x => clip(x, from)) as T;
  if (o && typeof o === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      out[k] = k === 'points' && Array.isArray(v) ? window_(v as Pt[], from) : clip(v, from);
    }
    return out as T;
  }
  return o;
}

const VIEWS = ['charts', 'factors', 'cycle'] as const;

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;
  const y = req.nextUrl.searchParams.get('years') ?? '10';
  // any span down to about a week (a custom lookback in weeks or months sends a fraction of a year)
  const years = y === 'max' ? null : Math.min(80, Math.max(0.015, Number(y) || 10));
  const nation = (req.nextUrl.searchParams.get('nation') ?? 'US').toUpperCase();
  if (!NATION.test(nation)) return NextResponse.json({ error: 'Unknown nation.' }, { status: 400 });
  const v = req.nextUrl.searchParams.get('view') ?? 'charts';
  const view = (VIEWS as readonly string[]).includes(v) ? v as (typeof VIEWS)[number] : 'charts';
  try {
    const from = years === null ? null : Date.now() - years * YEAR_MS;
    const own = view === 'cycle' ? null : nation === 'US' ? (view === 'charts' ? 'dashboard' : 'factors') : `country.${nation}`;
    const ids = ['flags', ...(own ? [own] : []), ...(view === 'factors' ? ['news'] : []),
      ...(view === 'cycle' ? ['sector-rotation', 'prices'] : [])];
    const got = Object.fromEntries(await Promise.all(ids.map(async id => [id, await item(id)] as const))) as Record<string, unknown>;
    const it = (id: string) => (got[id] as ItemData | undefined)?.item ?? null;
    const flags = it('flags') as { nations?: { code: string }[] } | null;
    if (flags?.nations?.length) warmNations(flags.nations);
    const mine = own ? it(own) as { charts?: unknown; factors?: unknown } | null : null;
    const prices = got.prices as PricesData | undefined;
    return NextResponse.json({
      asof: (own ? (got[own] as ItemData).asof : (got['sector-rotation'] as ItemData).asof) ?? null,
      years: years ?? 'max', nation, view, nations: flags?.nations ?? [],
      flags: view === 'factors' ? flags : null,
      news: view === 'factors' ? it('news') : null,
      factors: view === 'factors' ? clip((nation === 'US' ? mine : mine?.factors) ?? null, from) : null,
      dashboard: view === 'charts' ? clip((nation === 'US' ? mine : mine?.charts) ?? null, from) : null,
      cycle: view === 'cycle' ? cycleOf(it('sector-rotation'), from) : null,
      seasonals: prices?.seasonals ?? [], sectors: prices?.sectors ?? [],
      assets: prices ? ASSETS.map(([t, name]) => {
        const pts = prices.assets[t]?.points ?? [];
        return { symbol: t, name, points: window_(pts, from),
          change13: changeOver(pts, 13 * WEEK_MS), change52: changeOver(pts, 52 * WEEK_MS) };
      }) : [],
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
