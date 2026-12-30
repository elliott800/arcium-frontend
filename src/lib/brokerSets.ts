// Broker API sets: a person's brokerage connections, managed from the username menu (Brokerage accounts, /account/brokers).
// A set is a broker (OANDA, Webull, ...), its environment (practice or live), one API key and the account IDs it holds,
// each with an optional name. The key and the full account IDs are sealed in the credentials table (AES-256-GCM,
// src/lib/secrets.ts); this table keeps only names and the last 4 characters of each, for display.
// An engine is linked to one account from its card in the Engine Hangar (engine_broker_links). The engine's machine,
// signed with its own key, reads back only the accounts linked to its engines (/api/machine/broker-sets).

import { randomBytes } from 'crypto';
import { getDb } from '@/lib/db';
import { open as openSecret, seal, type Sealed } from '@/lib/secrets';

export const BROKERS = ['OANDA', 'Webull', 'Interactive Brokers', 'Alpaca'] as const;
export const ENVIRONMENTS = ['practice', 'live'] as const;
/** Optional credentials a broker may need beside the API key (each sealed with it, shown by its last 4 characters). */
export const EXTRAS = ['app_secret', 'secret_key', 'public_key'] as const;
export type Extra = typeof EXTRAS[number];
const KIND = 'broker_set';

export interface AccountHint { key: string; label: string; hint: string }
export interface BrokerSet {
  id: string; name: string; broker: string; environment: string; key_hint: string | null;
  accounts: AccountHint[]; extra_hints: Partial<Record<Extra, string>>; created_at: string; updated_at: string;
}
interface Secret { api_key: string; account_ids: string[]; account_keys?: string[]; app_secret?: string; secret_key?: string; public_key?: string }
export interface AccountInput { id: string; label?: string }

let ready: Promise<void> | null = null;
function ensure(): Promise<void> {
  ready ??= (async () => {
    const db = getDb();
    await db.prepare(`CREATE TABLE IF NOT EXISTS broker_sets (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_username text NOT NULL,
      name text NOT NULL,
      broker text NOT NULL,
      environment text NOT NULL DEFAULT 'practice',
      credential_id uuid REFERENCES credentials(id) ON DELETE SET NULL,
      key_hint text,
      accounts jsonb NOT NULL DEFAULT '[]',
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (owner_username, name))`).run();
    await db.prepare(`ALTER TABLE broker_sets ADD COLUMN IF NOT EXISTS extra_hints jsonb NOT NULL DEFAULT '{}'`).run();
    await db.prepare(`CREATE TABLE IF NOT EXISTS engine_broker_links (
      machine_name text NOT NULL,
      engine text NOT NULL,
      owner_username text NOT NULL,
      set_id uuid NOT NULL REFERENCES broker_sets(id) ON DELETE CASCADE,
      account_key text NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (machine_name, engine))`).run();
  })().catch(e => { ready = null; throw e; });
  return ready;
}

const hint = (v: string) => (v.length <= 4 ? '••••' : `••••${v.slice(-4)}`);
const clean = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
const newKey = () => randomBytes(6).toString('hex');

export class BrokerSetError extends Error {}

function checkName(name: string) { if (!name) throw new BrokerSetError('Give the set a name.'); }
function checkBroker(broker: string) { if (!broker) throw new BrokerSetError('Name the broker.'); }
function checkEnv(env: string) {
  if (!(ENVIRONMENTS as readonly string[]).includes(env)) throw new BrokerSetError('Environment must be practice or live.');
}
function checkAccounts(accts: AccountInput[]) {
  for (const a of accts) if (!/^[A-Za-z0-9._:-]{1,64}$/.test(a.id)) throw new BrokerSetError(`"${a.label || 'account'}": an account ID is letters, digits, . _ : - (up to 64).`);
}
const parseHints = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v ?? []) as AccountHint[];

/** The sealed key and accounts, each account with its permanent key (older sets get keys from their display rows). */
function unseal(r: Sealed, hints: AccountHint[]): { api_key: string; accounts: { key: string; id: string }[]; extras: Partial<Record<Extra, string>> } {
  const s = openSecret<Partial<Secret>>(r);
  const ids = Array.isArray(s.account_ids) ? s.account_ids : [];
  const keys = Array.isArray(s.account_keys) ? s.account_keys : [];
  const extras: Partial<Record<Extra, string>> = {};
  for (const x of EXTRAS) if (typeof s[x] === 'string' && s[x]) extras[x] = s[x];
  return { api_key: s.api_key ?? '', accounts: ids.map((id, i) => ({ id, key: keys[i] ?? hints[i]?.key ?? String(i) })), extras };
}
const parseObj = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v ?? {}) as Partial<Record<Extra, string>>;
const sealed = (api_key: string, accounts: { key: string; id: string }[], extras: Partial<Record<Extra, string>>) =>
  seal({ api_key, account_ids: accounts.map(a => a.id), account_keys: accounts.map(a => a.key), ...extras } satisfies Secret);

function rowOut(r: Record<string, unknown>): BrokerSet {
  return {
    id: String(r.id), name: String(r.name), broker: String(r.broker), environment: String(r.environment),
    key_hint: (r.key_hint as string | null) ?? null,
    accounts: parseHints(r.accounts).map((h, i) => ({ ...h, key: h.key ?? String(i) })),
    extra_hints: parseObj(r.extra_hints),
    created_at: String(r.created_at), updated_at: String(r.updated_at),
  };
}

export async function listSets(owner: string): Promise<BrokerSet[]> {
  await ensure();
  const rows = await getDb().prepare(`SELECT id::text AS id, name, broker, environment, key_hint, accounts, extra_hints, created_at, updated_at
      FROM broker_sets WHERE owner_username = ? ORDER BY name`).all(owner) as Record<string, unknown>[];
  return rows.map(rowOut);
}

export async function createSet(owner: string, body: Record<string, unknown>): Promise<void> {
  await ensure();
  const name = clean(body.name, 80), broker = clean(body.broker, 60), environment = clean(body.environment || 'practice', 10);
  const apiKey = clean(body.api_key, 4000);
  const accts = (Array.isArray(body.accounts) ? body.accounts : []).map(a => ({ id: clean((a as AccountInput).id, 64), label: clean((a as AccountInput).label, 60) }))
    .filter(a => a.id).map(a => ({ ...a, key: newKey() }));
  checkName(name); checkBroker(broker); checkEnv(environment); checkAccounts(accts);
  if (!apiKey) throw new BrokerSetError('Enter the API key.');
  const extras: Partial<Record<Extra, string>> = {};
  for (const x of EXTRAS) { const v = clean(body[x], 4000); if (v) extras[x] = v; }
  const db = getDb();
  if (await db.prepare('SELECT 1 FROM broker_sets WHERE owner_username = ? AND name = ?').get(owner, name)) throw new BrokerSetError(`You already have a set named "${name}".`);
  const s = sealed(apiKey, accts, extras);
  const cred = await db.prepare(`INSERT INTO credentials (owner_username, kind, label, ciphertext, iv, tag) VALUES (?, ?, ?, ?, ?, ?)
      RETURNING id::text AS id`).get(owner, KIND, `${name} · ${Date.now()}`, s.ciphertext, s.iv, s.tag) as { id: string };
  await db.prepare(`INSERT INTO broker_sets (owner_username, name, broker, environment, credential_id, key_hint, accounts, extra_hints)
      VALUES (?, ?, ?, ?, ?::uuid, ?, ?::jsonb, ?::jsonb)`)
    .run(owner, name, broker, environment, cred.id, hint(apiKey),
      JSON.stringify(accts.map(a => ({ key: a.key, label: a.label || `Account ${hint(a.id)}`, hint: hint(a.id) }))),
      JSON.stringify(Object.fromEntries(Object.entries(extras).map(([k, v]) => [k, hint(v)]))));
}

/** Change a set: rename, broker, environment, replace the key, set or clear the optional credentials, add, edit (number and
 *  name) or remove accounts. */
export async function updateSet(owner: string, id: string, body: Record<string, unknown>): Promise<void> {
  await ensure();
  const db = getDb();
  const row = await db.prepare(`SELECT b.id::text AS id, b.name, b.broker, b.environment, b.credential_id::text AS credential_id, b.accounts, b.extra_hints,
      c.ciphertext, c.iv, c.tag FROM broker_sets b LEFT JOIN credentials c ON c.id = b.credential_id
      WHERE b.id = ?::uuid AND b.owner_username = ?`).get(id, owner) as Record<string, unknown> | undefined;
  if (!row) throw new BrokerSetError('That set was not found.');
  const name = body.name !== undefined ? clean(body.name, 80) : String(row.name);
  const broker = body.broker !== undefined ? clean(body.broker, 60) : String(row.broker);
  const environment = body.environment !== undefined ? clean(body.environment, 10) : String(row.environment);
  checkName(name); checkBroker(broker); checkEnv(environment);
  if (name !== row.name && await db.prepare('SELECT 1 FROM broker_sets WHERE owner_username = ? AND name = ? AND id <> ?::uuid').get(owner, name, id))
    throw new BrokerSetError(`You already have a set named "${name}".`);

  let hints = parseHints(row.accounts).map((h, i) => ({ ...h, key: h.key ?? String(i) }));
  const sec = row.ciphertext ? unseal(row as unknown as Sealed, hints)
    : { api_key: '', accounts: [] as { key: string; id: string }[], extras: {} as Partial<Record<Extra, string>> };
  const extraHints = parseObj(row.extra_hints);
  const clear = Array.isArray(body.clear) ? body.clear.map(String) : [];
  for (const x of EXTRAS) {                             // set (a non-empty value) or clear (listed in `clear`) each optional credential
    const v = body[x] !== undefined ? clean(body[x], 4000) : '';
    if (v) { sec.extras[x] = v; extraHints[x] = hint(v); }
    else if (clear.includes(x)) { delete sec.extras[x]; delete extraHints[x]; }
  }
  let keyHint: string | undefined;
  if (body.api_key !== undefined && clean(body.api_key, 4000)) { sec.api_key = clean(body.api_key, 4000); keyHint = hint(sec.api_key); }
  if (body.remove_account !== undefined) {
    const k = clean(body.remove_account, 40);
    sec.accounts = sec.accounts.filter(a => a.key !== k);
    hints = hints.filter(h => h.key !== k);
    await db.prepare('DELETE FROM engine_broker_links WHERE set_id = ?::uuid AND account_key = ?').run(id, k);
  }
  if (body.rename_account !== undefined) {
    const k = clean(body.rename_account, 40), label = clean(body.label, 60);
    hints = hints.map(h => h.key === k ? { ...h, label: label || `Account ${h.hint}` } : h);
  }
  if (body.edit_account !== undefined) {               // change an account's number and/or name; its key (and engine links) stay
    const k = clean(body.edit_account, 40);
    const acct = sec.accounts.find(x => x.key === k);
    if (!acct) throw new BrokerSetError('That account was not found.');
    const newId = body.account_id !== undefined ? clean(body.account_id, 64) : '';
    if (newId) { checkAccounts([{ id: newId }]); acct.id = newId; }
    hints = hints.map(h => h.key !== k ? h : {
      ...h, hint: newId ? hint(newId) : h.hint,
      label: body.label !== undefined ? (clean(body.label, 60) || `Account ${newId ? hint(newId) : h.hint}`)
        : (newId && h.label === `Account ${h.hint}` ? `Account ${hint(newId)}` : h.label),
    });
  }
  if (Array.isArray(body.add_accounts)) {
    const add = body.add_accounts.map(a => ({ id: clean((a as AccountInput).id, 64), label: clean((a as AccountInput).label, 60) })).filter(a => a.id);
    checkAccounts(add);
    for (const a of add) {
      const key = newKey();
      sec.accounts.push({ key, id: a.id });
      hints.push({ key, label: a.label || `Account ${hint(a.id)}`, hint: hint(a.id) });
    }
  }
  const s = sealed(sec.api_key, sec.accounts, sec.extras);
  await db.prepare('UPDATE credentials SET ciphertext = ?, iv = ?, tag = ?, updated_at = now() WHERE id = ?::uuid').run(s.ciphertext, s.iv, s.tag, row.credential_id);
  await db.prepare(`UPDATE broker_sets SET name = ?, broker = ?, environment = ?, key_hint = COALESCE(?, key_hint), accounts = ?::jsonb,
      extra_hints = ?::jsonb, updated_at = now() WHERE id = ?::uuid AND owner_username = ?`)
    .run(name, broker, environment, keyHint ?? null, JSON.stringify(hints), JSON.stringify(extraHints), id, owner);
}

export async function deleteSet(owner: string, id: string): Promise<void> {
  await ensure();
  const db = getDb();
  const row = await db.prepare('SELECT credential_id::text AS credential_id FROM broker_sets WHERE id = ?::uuid AND owner_username = ?').get(id, owner) as { credential_id: string | null } | undefined;
  if (!row) throw new BrokerSetError('That set was not found.');
  await db.prepare('DELETE FROM broker_sets WHERE id = ?::uuid AND owner_username = ?').run(id, owner);   // its engine links go with it
  if (row.credential_id) await db.prepare('DELETE FROM credentials WHERE id = ?::uuid AND kind = ?').run(row.credential_id, KIND);
}

// ── engine links: an engine on a machine trades one account of one set ──

export interface LinkOption { set_id: string; set_name: string; broker: string; environment: string; account_key: string; label: string; hint: string }
export interface EngineLink { machine_name: string; engine: string; set_id: string; account_key: string }

/** The accounts a person can link an engine to, and their engines' current links. */
export async function linkOptions(owner: string): Promise<{ options: LinkOption[]; links: EngineLink[] }> {
  const sets = await listSets(owner);
  const options = sets.flatMap(s => s.accounts.map(a => ({ set_id: s.id, set_name: s.name, broker: s.broker, environment: s.environment,
    account_key: a.key, label: a.label, hint: a.hint })));
  const links = await getDb().prepare(`SELECT machine_name, engine, set_id::text AS set_id, account_key FROM engine_broker_links
      WHERE owner_username = ? ORDER BY machine_name, engine`).all(owner) as EngineLink[];
  return { options, links };
}

/** Link an engine to one of the person's accounts (set_id empty: unlink). The caller checks the person may use the machine. */
export async function setEngineLink(owner: string, machine: string, engine: string, setId: string | null, accountKey: string | null): Promise<void> {
  await ensure();
  const db = getDb();
  machine = clean(machine, 80); engine = clean(engine, 120);
  if (!machine || !engine) throw new BrokerSetError('Pick an engine.');
  if (!setId) {
    await db.prepare('DELETE FROM engine_broker_links WHERE machine_name = ? AND engine = ? AND owner_username = ?').run(machine, engine, owner);
    return;
  }
  const set = (await listSets(owner)).find(s => s.id === setId);
  if (!set || !set.accounts.some(a => a.key === accountKey)) throw new BrokerSetError('That account was not found.');
  const taken = await db.prepare('SELECT owner_username FROM engine_broker_links WHERE machine_name = ? AND engine = ?').get(machine, engine) as { owner_username: string } | undefined;
  if (taken && taken.owner_username !== owner) throw new BrokerSetError('Another account has linked this engine.');
  await db.prepare(`INSERT INTO engine_broker_links (machine_name, engine, owner_username, set_id, account_key) VALUES (?, ?, ?, ?::uuid, ?)
      ON CONFLICT (machine_name, engine) DO UPDATE SET set_id = EXCLUDED.set_id, account_key = EXCLUDED.account_key,
      owner_username = EXCLUDED.owner_username, updated_at = now()`).run(machine, engine, owner, setId, accountKey);
}

/** For a machine (signed with its own key): each of its engines' linked account, decrypted. */
type MachineLink = { set_name: string; broker: string; environment: string; api_key: string; account_id: string; account_label: string;
  updated_at: string } & Partial<Record<Extra, string>>;
export async function linksForMachine(machine: string): Promise<Record<string, MachineLink>> {
  await ensure();
  const rows = await getDb().prepare(`SELECT l.engine, l.account_key, GREATEST(l.updated_at, b.updated_at) AS updated_at, b.name, b.broker,
      b.environment, b.accounts, c.ciphertext, c.iv, c.tag
      FROM engine_broker_links l JOIN broker_sets b ON b.id = l.set_id AND b.owner_username = l.owner_username
      JOIN credentials c ON c.id = b.credential_id WHERE l.machine_name = ? ORDER BY l.engine`).all(machine) as Record<string, unknown>[];
  const out: Record<string, MachineLink> = {};
  for (const r of rows) {
    const hints = parseHints(r.accounts).map((h, i) => ({ ...h, key: h.key ?? String(i) }));
    const sec = unseal(r as unknown as Sealed, hints);
    const acct = sec.accounts.find(a => a.key === r.account_key);
    if (!acct) continue;
    out[String(r.engine)] = { set_name: String(r.name), broker: String(r.broker), environment: String(r.environment), api_key: sec.api_key,
      account_id: acct.id, account_label: hints.find(h => h.key === r.account_key)?.label ?? '', updated_at: String(r.updated_at), ...sec.extras };
  }
  return out;
}

/** The engines on these machines linked to a broker account that still has its key and that account (nothing decrypted). */
export async function linkedEngines(machines: string[]): Promise<Set<string>> {
  await ensure();
  const rows = await getDb().prepare(`SELECT l.engine, l.account_key, b.accounts
      FROM engine_broker_links l JOIN broker_sets b ON b.id = l.set_id AND b.owner_username = l.owner_username
      WHERE l.machine_name = ANY(?) AND b.credential_id IS NOT NULL`).all(machines) as Record<string, unknown>[];
  const out = new Set<string>();
  for (const r of rows) {
    const hints = parseHints(r.accounts).map((h, i) => ({ ...h, key: h.key ?? String(i) }));
    if (hints.some(h => h.key === r.account_key)) out.add(String(r.engine));
  }
  return out;
}
