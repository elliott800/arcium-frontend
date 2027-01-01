// API: the public Funds page (owner 2026-12-25). Signed out.
// GET [?rate=1m|5m|1h|1d|1w] [&fund=NAME] -> { rate, funds: [{ name, live_state, live_on, oos_start, live_day?, live: Curve | null, simulated: Curve | null }] }
// rate: the steps the points are shown at (default 1d; the last value of each step, and the record's first value);
// the stats always come from the whole record. fund: that fund only (its page).
// live_state (each fund is named after its engine, owner 2026-12-28): 'disconnected' when its engine has no broker
// account linked (with its key) or its live run last reported an error; else 'live' when the fund machine's last hangar
// report (in the last 10 minutes) has it set to live and its live run running; else 'off'. live_on = live_state 'live'.
// Only that word leaves the server: never the report, the link or the error.
// Curve = { points: [{ day, value }] (growth of 100; day is 'YYYY-MM-DD', or a UTC time 'YYYY-MM-DDTHH:MMZ' for live), stats: { start, end, days, total_return_pct, cagr_pct,
//           sharpe, max_drawdown_pct } }
// Each curve also carries `benchmark`: QQQ (the Nasdaq-100 fund) over the same days, as a growth of 100 with the same
// stats, from the Data Hub's daily closes (null when the Data Hub cannot be reached).
// oos_start: the first out-of-sample day of the simulated record (its rules were chosen on the days before it), from
// the fund machine's hangar report; the page draws the in-sample part in its own colour. A date only.
// nasdaq (the list only): { symbol: 'QQQ', name, live, simulated }: QQQ's stats (as a fund's) over the earliest-starting
// live record and the earliest-starting simulated record, for the Nasdaq card beside the funds (null where none), and
// day: QQQ over the funds' last 24 hours at 5 minutes, forex hours only, each step holding the last daily close
// (known at 21:00 UTC), rebased to 100, so its small graph reads like the funds' (null without closes).
// QQQ's daily closes count from 21:00 UTC of their day (after the New York close) wherever they are held forward.
// live_day (the list only, no `fund`): the live record's last 24 hours at 5 minutes, rebased to 100 at the window's
// start, for the small graph on each fund's card (null without a live record in that window).
// The live record's last 3 days come straight from the engine's NAV (backend_nav: engine, kind, time, NAV only).
// Performance only: the fund's name and its daily value. Never instruments, positions, orders, rules, models,
// account IDs or account size (values are rebased to 100).

import { NextResponse } from 'next/server';
import { FUND_MACHINES, getBackendNav, getDb, getFundPerformance } from '@/lib/db';
import { linkedEngines } from '@/lib/brokerSets';
import { apiPoints } from '@/lib/datahubApi';

export const dynamic = 'force-dynamic';

type Row = { fund_name: string; kind: string; day: string; nav: number };
type Close = { t: number; v: number };
const BENCH = 'QQQ';

type Rate = '1m' | '5m' | '1h' | '1d' | '1w';
const RATES: Rate[] = ['1m', '5m', '1h', '1d', '1w'];

/** The step a point falls in at a rate: as it is (1m), its 5 minutes, its hour, its day, or its week (from Monday). */
function stepOf(day: string, rate: Rate): string {
  if (rate === '1m') return day;
  if (rate === '5m') return day.length < 16 ? day : `${day.slice(0, 14)}${String(Math.floor(+day.slice(14, 16) / 5) * 5).padStart(2, '0')}`;
  if (rate === '1h') return day.slice(0, 13);
  if (rate === '1d') return day.slice(0, 10);
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** The last row of each step, after the record's first row (so a record shorter than a step still has a line). */
function atRate(navs: Row[], rate: Rate): Row[] {
  const last = new Map<string, Row>();
  for (const r of navs) last.set(stepOf(r.day, rate), r);
  const out = [...last.values()];
  return out[0] === navs[0] ? out : [navs[0], ...out];
}

function curve(rows: Row[], rate: Rate = '1m') {
  const navs = rows.filter(r => Number.isFinite(r.nav) && r.nav > 0);
  if (navs.length < 2) return null;
  const base = navs[0].nav;
  const points = atRate(navs, rate).map(r => ({ day: r.day, value: Math.round((r.nav / base) * 100 * 100) / 100 }));
  // Sharpe from daily closes (the last value of each day), so an hourly live record is not annualised as daily
  const closes = [...new Map(navs.map(r => [r.day.slice(0, 10), r.nav])).values()];
  const rets = closes.slice(1).map((v, i) => v / closes[i] - 1);
  const mean = rets.length ? rets.reduce((a, b) => a + b, 0) / rets.length : 0;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1));
  let peak = -Infinity, dd = 0;
  for (const r of navs) { peak = Math.max(peak, r.nav); dd = Math.min(dd, r.nav / peak - 1); }
  const total = navs[navs.length - 1].nav / base - 1;
  const years = (Date.parse(navs[navs.length - 1].day) - Date.parse(navs[0].day)) / (365.25 * 864e5);
  const round = (x: number, n = 2) => Math.round(x * 10 ** n) / 10 ** n;
  return {
    points,
    stats: {
      start: navs[0].day, end: navs[navs.length - 1].day, days: navs.length,
      total_return_pct: round(total * 100),
      cagr_pct: years >= 0.25 ? round(((1 + total) ** (1 / years) - 1) * 100) : null,
      sharpe: sd > 0 && rets.length >= 20 ? round((mean / sd) * Math.sqrt(252)) : null,
      max_drawdown_pct: round(dd * 100),
    },
  };
}

/** A daily close is known only after 4 pm New York: the Data Hub stamps a bar at its day's start, so each close is
 *  moved to 21:00 UTC of its day (after the close, summer or winter) before it is held forward. */
const CLOSE_UTC_H = 21;
const atClose = (closes: Close[]) => closes.map(c => {
  const d = new Date(c.t);
  return { t: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), CLOSE_UTC_H), v: c.v };
});

/** Forex is open from Sunday 5 pm to Friday 5 pm, New York time. */
const NY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', hourCycle: 'h23' });
function forexOpen(t: number): boolean {
  const parts = Object.fromEntries(NY.formatToParts(new Date(t)).map(p => [p.type, p.value]));
  const h = +parts.hour;
  if (parts.weekday === 'Sat') return false;
  if (parts.weekday === 'Sun') return h >= 17;
  if (parts.weekday === 'Fri') return h < 17;
  return true;
}

/** QQQ for the Nasdaq card's small graph (owner, 2027-01-01): the same 24 hours as the funds' cards, at 5 minutes,
 *  during forex hours only; each step holds QQQ's last close known by then, rebased to 100 at the window's start. */
function benchDay(end: number, closes: Close[]) {
  const out: { day: string; value: number }[] = [];
  let j = -1, base = 0;
  const from = Math.floor((end - 864e5) / 3e5) * 3e5;
  for (let t = from; t <= end; t += 3e5) {
    if (!forexOpen(t)) continue;
    while (j + 1 < closes.length && closes[j + 1].t <= t) j++;
    if (j < 0) continue;
    base ||= closes[j].v;
    out.push({ day: new Date(t).toISOString().slice(0, 16) + 'Z', value: Math.round((closes[j].v / base) * 100 * 1000) / 1000 });
  }
  return out.length > 1 ? out : null;
}

/** The benchmark on the fund's own days: its last close on or before each day, then the same curve and stats. */
function benchmarkOn(days: string[], closes: Close[]) {
  if (!closes.length || days.length < 2) return null;
  const out: Row[] = [];
  let j = -1;
  for (const day of days) {
    const t = Date.parse(day.length === 10 ? `${day}T23:59:59Z` : day);
    while (j + 1 < closes.length && closes[j + 1].t <= t) j++;
    if (j >= 0) out.push({ fund_name: BENCH, kind: 'benchmark', day, nav: closes[j].v });
  }
  const c = curve(out);
  return c ? { symbol: BENCH, ...c } : null;
}

type LiveState = 'live' | 'off' | 'disconnected';
const atUtc = (d: string) => (d.length === 10 ? `${d}T00:00:00Z` : d);

/** Each engine's live state, from the fund machines' hangar reports (fresh ones only) and its broker link. */
async function liveStates(): Promise<{ states: Map<string, LiveState>; oos: Map<string, string> }> {
  const on = new Set<string>(), failing = new Set<string>();
  const oos = new Map<string, string>();
  let linked = new Set<string>();
  try {
    const rows = await getDb().prepare(
      `SELECT live_status->'hangar' AS hangar FROM machines
       WHERE machine_name = ANY(?) AND live_status_at > now() - interval '10 minutes'`
    ).all([...FUND_MACHINES]) as { hangar: Record<string, { run?: string; oos_start?: string | null; states?: { live?: { state?: string; error?: string | null } } }> | null }[];
    for (const r of rows) for (const [engine, h] of Object.entries(r.hangar ?? {})) {
      if (typeof h?.oos_start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(h.oos_start)) oos.set(engine, h.oos_start);
      if (h?.states?.live?.error) failing.add(engine);
      else if (h?.run === 'live' && h.states?.live?.state === 'running') on.add(engine);
    }
    linked = await linkedEngines([...FUND_MACHINES]);
  } catch { /* no report or links: every light shows not connected */ }
  const states = new Map<string, LiveState>([...new Set([...on, ...failing, ...linked])].map(e =>
    [e, !linked.has(e) || failing.has(e) ? 'disconnected' : on.has(e) ? 'live' : 'off']));
  return { states, oos };
}

/** The live record's last 24 hours at 5 minutes, rebased to 100 at the window's start (the card's small graph). */
function lastDay(rows: Row[]) {
  const live = rows.filter(r => Number.isFinite(r.nav) && r.nav > 0);
  if (live.length < 2) return null;
  const end = Date.parse(atUtc(live[live.length - 1].day));
  const day = live.filter(r => Date.parse(atUtc(r.day)) >= end - 864e5);
  if (day.length < 2) return null;
  const pts = atRate(day, '5m');
  const base = pts[0].nav;
  return pts.map(r => ({ day: r.day, value: Math.round((r.nav / base) * 100 * 1000) / 1000 }));
}

/** The live record with its last 3 days by the minute, read as it happens from the engine's own NAV (backend_nav, NAV
 *  only); the synced rows before that. Without the link, the synced rows as they are. */
async function withFreshLive(rows: Row[], names: string[]): Promise<Row[]> {
  const fresh = await getBackendNav(names, 'live', new Date(Date.now() - 3 * 864e5));
  if (!fresh.length) return rows;
  const first = new Map<string, string>();
  for (const r of fresh) if (!first.has(r.engine)) first.set(r.engine, r.at);
  const kept = rows.filter(r => r.kind !== 'live' || !first.has(r.fund_name) || r.day < first.get(r.fund_name)!);
  const out = [...kept, ...fresh.map(r => ({ fund_name: r.engine, kind: 'live', day: r.at, nav: r.nav }))];
  return out.sort((a, b) => (a.fund_name + a.kind + a.day < b.fund_name + b.kind + b.day ? -1 : 1));
}

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const rate: Rate = (RATES as string[]).includes(q.get('rate') ?? '') ? q.get('rate') as Rate : '1d';
  const only = q.get('fund');
  const synced = (await getFundPerformance()).filter(r => !only || r.fund_name === only);
  const { states: live, oos } = await liveStates();
  const names = [...new Set(synced.map(r => r.fund_name))].sort();
  const rows = await withFreshLive(synced, names);
  let closes: Close[] = [];
  try {
    closes = atClose(((await apiPoints([`price:${BENCH}`]))[`price:${BENCH}`] ?? []).map(p => ({ t: p.t > 1e11 ? p.t : p.t * 1000, v: p.v })));
  } catch { /* no benchmark this time: the funds still show */ }
  const withBench = (c: ReturnType<typeof curve>) => (c ? { ...c, benchmark: benchmarkOn(c.points.map(p => p.day), closes) } : null);
  const funds = names.map(name => ({
    name,
    oos_start: oos.get(name) ?? null,
    ...(only ? {} : { live_day: lastDay(rows.filter(r => r.fund_name === name && r.kind === 'live')) }),
    live_state: live.get(name) ?? 'disconnected',
    live_on: live.get(name) === 'live',
    live: withBench(curve(rows.filter(r => r.fund_name === name && r.kind === 'live'), rate)),
    simulated: withBench(curve(rows.filter(r => r.fund_name === name && r.kind === 'simulated'), rate)),
  }));
  // the Nasdaq card on the list (owner, 2026-12-31): QQQ over the longest live and the longest simulated record, with
  // the same stats as a fund's card, so the funds can be read against it
  const longest = (k: 'live' | 'simulated') => funds.map(f => f[k]).filter(c => c != null)
    .sort((x, y) => x!.stats.start.localeCompare(y!.stats.start) || y!.stats.end.localeCompare(x!.stats.end))[0] ?? null;
  const nasdaq = only ? undefined : {
    symbol: BENCH, name: 'Nasdaq-100',
    live: longest('live')?.benchmark?.stats ?? null,
    simulated: longest('simulated')?.benchmark?.stats ?? null,
    // its small graph ends where the funds' last-24-hours graphs end (now, when none has one)
    day: benchDay(Math.max(0, ...funds.map(f => f.live_day?.length ? Date.parse(atUtc(f.live_day[f.live_day.length - 1].day)) : 0)) || Date.now(), closes),
  };
  return NextResponse.json({ rate, funds, ...(nasdaq ? { nasdaq } : {}) }, { headers: { 'Cache-Control': `public, max-age=${rate === '1m' || rate === '5m' ? 15 : 60}` } });
}
