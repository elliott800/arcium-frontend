import 'server-only';
// The Data Hub API (the midend, arcium_midend/api) for the site's server code: ready time series from GET /v1/points
// at DATAHUB_API_URL, authenticated as the site with MIDEND_SECRET (full history). The site's dashboards read
// recorded data here, never from the warehouse tables (owner, 2026-11-24). The API decides which recording a part
// reads: fred:<id> (as FRED publishes it now, else first releases), price:<symbol> (daily closes, the most current
// source), putcall:<ratio>, breadth:<fund>. Throws when the API cannot be reached, so a page can say so.

import type { Point } from '@/lib/macro';

const MAX_PARTS = 100;          // the API's limit per request

/** Each part's points in time order ([] where the Data Hub does not record it). */
export async function apiPoints(parts: string[]): Promise<Record<string, Point[]>> {
  const base = (process.env.DATAHUB_API_URL ?? '').replace(/\/+$/, '');
  if (!base) throw new Error('DATAHUB_API_URL is not set');
  const want = [...new Set(parts)];
  const out: Record<string, Point[]> = {};
  for (let i = 0; i < want.length; i += MAX_PARTS) {
    const chunk = want.slice(i, i + MAX_PARTS);
    const r = await fetch(`${base}/v1/points?parts=${encodeURIComponent(chunk.join(','))}`, {
      headers: { 'X-Midend-Key': process.env.MIDEND_SECRET ?? '' }, cache: 'no-store',
    });
    if (!r.ok) throw new Error(`Data Hub API ${r.status}`);
    const body = await r.json() as { points?: Record<string, { points?: [number, number][] }> };
    for (const p of chunk) {
      out[p] = (body.points?.[p]?.points ?? []).map(([t, v]) => ({ t, v })).filter(x => Number.isFinite(x.t) && Number.isFinite(x.v));
    }
  }
  return out;
}
