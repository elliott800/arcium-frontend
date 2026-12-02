import 'server-only';
import { getDb } from '@/lib/db';
import { cleanSettings, type EngineSettings } from '@/lib/engineSettings';

// Engine configurations, kept on the site so editing is instant: each silo's sim and live engine has a portfolio
// (its instruments) and the models assigned to it (one per instrument, or '*' for every instrument). The laptop
// is sent the change in the background (apply_watchlist / add_model_to_silo). The Engine Hangar keeps named copies.
// The tables are created here on first use, so a deploy is the whole migration.

export interface EngineModel { model_hash: string; signal_name: string; catalog_source?: string; data_rate?: string; type?: string; oos_sr?: number | null; ins_sr?: number | null; [k: string]: unknown }
export interface EngineConfig {
  silo_key: string; engine_kind: 'sim' | 'live';
  portfolio_name: string | null;
  instruments: string[];
  models: Record<string, EngineModel>;          // instrument (or '*' = every instrument) -> its model
  settings: EngineSettings;                     // rotators, risk, transaction model, accounts + allocations
  updated_at?: string | null;
}
export interface HangarEntry { name: string; engine_group: string | null; silo_key: string; engine_kind: string; config: EngineConfig; created_at: string; updated_at: string }

let ready: Promise<void> | null = null;
function ensure(): Promise<void> {
  if (!ready) {
    const db = getDb();
    ready = (async () => {
      await db.prepare(`CREATE TABLE IF NOT EXISTS engine_configs (
        username text NOT NULL, silo_key text NOT NULL, engine_kind text NOT NULL,
        portfolio_name text, instruments jsonb NOT NULL DEFAULT '[]'::jsonb, models jsonb NOT NULL DEFAULT '{}'::jsonb,
        updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (username, silo_key, engine_kind))`).run();
      await db.prepare(`CREATE TABLE IF NOT EXISTS engine_hangar (
        username text NOT NULL, name text NOT NULL, silo_key text NOT NULL, engine_kind text NOT NULL,
        config jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (username, name))`).run();
      await db.prepare(`ALTER TABLE engine_configs ADD COLUMN IF NOT EXISTS settings jsonb NOT NULL DEFAULT '{}'::jsonb`).run();
      // a hangar engine is a pair (sim + live) sharing a group: the name the user gave it
      await db.prepare(`ALTER TABLE engine_hangar ADD COLUMN IF NOT EXISTS engine_group text`).run();
      await db.prepare(`CREATE TABLE IF NOT EXISTS engine_hangar_migrated (
        username text PRIMARY KEY, migrated_at timestamptz NOT NULL DEFAULT now())`).run();
    })().catch(e => { ready = null; throw e; });
  }
  return ready;
}

const asJson = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v);

export async function getEngineConfig(username: string, siloKey: string, kind: 'sim' | 'live'): Promise<EngineConfig | null> {
  await ensure();
  const r = await getDb().prepare(`SELECT portfolio_name, instruments, models, settings, updated_at FROM engine_configs
    WHERE username = ? AND silo_key = ? AND engine_kind = ?`).get(username, siloKey, kind) as
    { portfolio_name: string | null; instruments: unknown; models: unknown; settings: unknown; updated_at: string } | undefined;
  if (!r) return null;
  return { silo_key: siloKey, engine_kind: kind, portfolio_name: r.portfolio_name, instruments: asJson(r.instruments) ?? [],
           models: asJson(r.models) ?? {}, settings: cleanSettings(asJson(r.settings), kind), updated_at: r.updated_at };
}

export async function putEngineConfig(username: string, c: EngineConfig): Promise<EngineConfig> {
  await ensure();
  await getDb().prepare(`INSERT INTO engine_configs (username, silo_key, engine_kind, portfolio_name, instruments, models, settings, updated_at)
    VALUES (?, ?, ?, ?, ?::jsonb, ?::jsonb, ?::jsonb, now())
    ON CONFLICT (username, silo_key, engine_kind) DO UPDATE SET portfolio_name = EXCLUDED.portfolio_name,
      instruments = EXCLUDED.instruments, models = EXCLUDED.models, settings = EXCLUDED.settings, updated_at = now()`)
    .run(username, c.silo_key, c.engine_kind, c.portfolio_name, JSON.stringify(c.instruments), JSON.stringify(c.models),
         JSON.stringify(c.settings ?? cleanSettings(null, c.engine_kind)));
  return (await getEngineConfig(username, c.silo_key, c.engine_kind))!;
}

/**
 * Named engines: each hangar entry is an engine bound to a silo and to sim or live. A silo engine that was set up
 * before named engines existed (a row in engine_configs with no hangar entry for the same silo and kind) becomes a
 * named engine called "<silo_key> <kind>". Runs once per user (engine_hangar_migrated), so an engine the
 * user destroys is not rebuilt from its silo's last active setup.
 */
export async function ensureNamedEngines(username: string): Promise<void> {
  await ensure();
  const first = await getDb().prepare(`INSERT INTO engine_hangar_migrated (username) VALUES (?)
    ON CONFLICT (username) DO NOTHING RETURNING username`).get(username);
  if (!first) return;
  await getDb().prepare(`INSERT INTO engine_hangar (username, name, silo_key, engine_kind, config)
    SELECT c.username, left(c.silo_key || ' ' || c.engine_kind, 60), c.silo_key, c.engine_kind,
           jsonb_build_object('silo_key', c.silo_key, 'engine_kind', c.engine_kind, 'portfolio_name', c.portfolio_name,
                              'instruments', c.instruments, 'models', c.models)
    FROM engine_configs c
    WHERE c.username = ? AND NOT EXISTS (
      SELECT 1 FROM engine_hangar h WHERE h.username = c.username AND h.silo_key = c.silo_key AND h.engine_kind = c.engine_kind)
    ON CONFLICT (username, name) DO NOTHING`).run(username);
}

export async function listHangar(username: string): Promise<HangarEntry[]> {
  await ensure();
  await ensureNamedEngines(username);
  const rows = await getDb().prepare(`SELECT name, engine_group, silo_key, engine_kind, config, created_at, updated_at FROM engine_hangar
    WHERE username = ? ORDER BY coalesce(engine_group, name), engine_kind`).all(username) as (Omit<HangarEntry, 'config'> & { config: unknown })[];
  return rows.map(r => {
    const config = asJson(r.config) as EngineConfig;
    const kind = r.engine_kind === 'live' ? 'live' : 'sim';
    return { ...r, config: { ...config, settings: cleanSettings(config?.settings, kind) } };
  });
}

export async function saveHangar(username: string, name: string, c: EngineConfig, group: string | null = null): Promise<void> {
  await ensure();
  await getDb().prepare(`INSERT INTO engine_hangar (username, name, engine_group, silo_key, engine_kind, config) VALUES (?, ?, ?, ?, ?, ?::jsonb)
    ON CONFLICT (username, name) DO UPDATE SET silo_key = EXCLUDED.silo_key, engine_kind = EXCLUDED.engine_kind,
      engine_group = coalesce(EXCLUDED.engine_group, engine_hangar.engine_group),
      config = EXCLUDED.config, updated_at = now()`).run(username, name, group, c.silo_key, c.engine_kind, JSON.stringify(c));
}

/** The pair's hangar names for a group: "<group> (sim)" and "<group> (live)". */
export const pairName = (group: string, kind: 'sim' | 'live') => `${group} (${kind})`;

export async function deleteHangarGroup(username: string, group: string): Promise<number> {
  await ensure();
  const r = await getDb().prepare(`DELETE FROM engine_hangar WHERE username = ? AND (engine_group = ? OR (engine_group IS NULL AND name = ?))`)
    .run(username, group, group) as { changes?: number; rowCount?: number };
  return r.changes ?? r.rowCount ?? 0;
}

export async function deleteHangar(username: string, name: string): Promise<boolean> {
  await ensure();
  const r = await getDb().prepare(`DELETE FROM engine_hangar WHERE username = ? AND name = ?`).run(username, name) as { changes?: number; rowCount?: number };
  return (r.changes ?? r.rowCount ?? 0) > 0;
}

/** Validates and trims an incoming config (symbols, at most 2000 instruments, models keyed by an instrument in it or '*'). */
export function cleanConfig(body: Record<string, unknown>): EngineConfig | string {
  const silo_key = String(body.silo_key ?? '').trim();
  const kind = String(body.engine_kind ?? body.kind ?? '');
  if (!/^[\w .:-]{1,120}$/.test(silo_key)) return 'silo_key required';
  if (kind !== 'sim' && kind !== 'live') return 'engine_kind must be sim or live';
  const instruments = [...new Set((Array.isArray(body.instruments) ? body.instruments : []).map(s => String(s).trim().toUpperCase())
    .filter(s => /^[A-Z0-9][A-Z0-9._^=\-/@]{0,24}$/.test(s)))].slice(0, 2000);
  const models: Record<string, EngineModel> = {};
  const raw = (body.models && typeof body.models === 'object') ? body.models as Record<string, unknown> : {};
  for (const [k, v] of Object.entries(raw)) {
    const key = k === '*' ? '*' : k.toUpperCase();
    if (key !== '*' && !instruments.includes(key)) continue;
    if (v && typeof v === 'object' && (v as EngineModel).model_hash) models[key] = v as EngineModel;
  }
  const name = body.portfolio_name == null ? null : String(body.portfolio_name).slice(0, 80);
  return { silo_key, engine_kind: kind, portfolio_name: name, instruments, models, settings: cleanSettings(body.settings, kind) };
}
