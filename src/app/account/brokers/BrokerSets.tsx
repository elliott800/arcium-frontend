'use client';

// Brokerage accounts: make a broker API set (broker, practice or live, the API key, account IDs), change it, bind it to
// a controller machine whose engines use it, or delete it. The API key and account IDs never come back to the browser:
// each shows as its last 4 characters.

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import s from './brokers.module.css';

interface Hint { key: string; label: string; hint: string }
type Extra = 'app_secret' | 'secret_key' | 'public_key';
interface Set { id: string; name: string; broker: string; environment: string; key_hint: string | null; accounts: Hint[];
  extra_hints?: Partial<Record<Extra, string>>; updated_at: string }
// optional credentials some brokers need beside the API key (each encrypted, shown by its last 4 characters)
const EXTRAS: [Extra, string][] = [['app_secret', 'App secret'], ['secret_key', 'Secret key'], ['public_key', 'Public key']];
interface Data { sets: Set[]; brokers: string[]; environments: string[]; can_store: boolean }
type Acct = { id: string; label: string };

async function call(method: string, body?: unknown): Promise<Data> {
  const r = await fetch('/api/me/broker-sets', { method, cache: 'no-store', headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error || `Error ${r.status}`);
  return d as Data;
}

function KeyInput({ value, onChange, placeholder, autoFocus, label = 'API key' }: { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; label?: string }) {
  const [show, setShow] = useState(false);
  return (
    <span className={s.keyRow}>
      <input className={s.input} type={show ? 'text' : 'password'} value={value} onChange={e => onChange(e.target.value)} autoFocus={autoFocus}
        placeholder={placeholder ?? `Paste the ${label.toLowerCase()}`} autoComplete="off" spellCheck={false} aria-label={label} />
      <button type="button" className={s.ghost} onClick={() => setShow(v => !v)}>{show ? 'Hide' : 'Show'}</button>
    </span>
  );
}

function AccountRows({ rows, setRows }: { rows: Acct[]; setRows: (r: Acct[]) => void }) {
  return (
    <div className={s.accts}>
      {rows.map((a, i) => (
        <div key={i} className={s.acctRow}>
          <input className={s.input} value={a.id} onChange={e => setRows(rows.map((x, k) => k === i ? { ...x, id: e.target.value } : x))}
            placeholder="Account ID" aria-label={`Account ID ${i + 1}`} autoComplete="off" spellCheck={false} />
          <input className={s.input} value={a.label} onChange={e => setRows(rows.map((x, k) => k === i ? { ...x, label: e.target.value } : x))}
            placeholder="Name (optional), e.g. Practice main" aria-label={`Account name ${i + 1}`} />
          <button type="button" className={s.ghost} onClick={() => setRows(rows.filter((_, k) => k !== i))} aria-label={`Remove account ${i + 1}`}>Remove</button>
        </div>
      ))}
      <button type="button" className={s.ghost} onClick={() => setRows([...rows, { id: '', label: '' }])}>+ Add account ID</button>
    </div>
  );
}

function NewSet({ data, onSaved, onCancel }: { data: Data; onSaved: (d: Data) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [broker, setBroker] = useState(data.brokers[0] ?? 'OANDA');
  const [other, setOther] = useState('');
  const [env, setEnv] = useState('practice');
  const [key, setKey] = useState('');
  const [rows, setRows] = useState<Acct[]>([{ id: '', label: '' }]);
  const [extras, setExtras] = useState<Partial<Record<Extra, string>>>({});
  const [showExtras, setShowExtras] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const brokerName = broker === '__other' ? other.trim() : broker;
  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    try {
      onSaved(await call('POST', { name: name.trim() || `${brokerName} ${env}`, broker: brokerName, environment: env, api_key: key.trim(),
        ...Object.fromEntries(Object.entries(extras).map(([k, v]) => [k, (v ?? '').trim()]).filter(([, v]) => v)),
        accounts: rows.filter(r => r.id.trim()).map(r => ({ id: r.id.trim(), label: r.label.trim() })) }));
      setKey(''); setExtras({});
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  return (
    <form className={`${s.card} ${s.form}`} onSubmit={save} aria-label="New broker API set">
      <h2>New broker API set</h2>
      <label className={s.field}><span>Set name</span>
        <input className={s.input} value={name} onChange={e => setName(e.target.value)} placeholder={`${brokerName || 'Broker'} ${env}`} /></label>
      <div className={s.two}>
        <label className={s.field}><span>Broker</span>
          <select className={s.input} value={broker} onChange={e => setBroker(e.target.value)}>
            {data.brokers.map(b => <option key={b} value={b}>{b}</option>)}
            <option value="__other">Other…</option>
          </select></label>
        {broker === '__other' && <label className={s.field}><span>Broker name</span>
          <input className={s.input} value={other} onChange={e => setOther(e.target.value)} placeholder="Broker name" /></label>}
        <div className={s.field}><span>Environment</span>
          <div className={s.seg} role="radiogroup" aria-label="Environment">
            {data.environments.map(v => <button key={v} type="button" role="radio" aria-checked={env === v} className={env === v ? s.on : ''} onClick={() => setEnv(v)}>{v === 'live' ? 'Live' : 'Practice'}</button>)}
          </div></div>
      </div>
      {env === 'live' && <p className={s.warn}>Live keys trade real money. Arcium engines trade the practice account only, so they will not use a live set.</p>}
      <label className={s.field}><span>API key</span><KeyInput value={key} onChange={setKey} /></label>
      {showExtras ? EXTRAS.map(([x, label]) => (
        <label key={x} className={s.field}><span>{label} <small className={s.muted}>(optional)</small></span>
          <KeyInput value={extras[x] ?? ''} onChange={v => setExtras({ ...extras, [x]: v })} label={label} /></label>
      )) : <button type="button" className={s.ghost} style={{ justifySelf: 'start' }} onClick={() => setShowExtras(true)}>+ App secret, secret key or public key (optional)</button>}
      <div className={s.field}><span>Account IDs</span><AccountRows rows={rows} setRows={setRows} /></div>
      {err && <p className={s.err}>{err}</p>}
      <div className={s.actions}>
        <button className={s.primary} type="submit" disabled={busy || !key.trim() || !brokerName}>{busy ? 'Saving…' : 'Save set'}</button>
        <button className={s.ghost} type="button" onClick={onCancel}>Cancel</button>
        <span className={s.muted}>The key is encrypted when saved and is never shown again: only its last 4 characters.</span>
      </div>
    </form>
  );
}

function SetCard({ set, onData }: { set: Set; onData: (d: Data) => void }) {
  const [replacing, setReplacing] = useState<'api_key' | Extra | null>(null);   // the credential being edited
  const [key, setKey] = useState('');
  const [adding, setAdding] = useState<Acct[] | null>(null);
  const [editing, setEditing] = useState<{ key: string; label: string; id: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const patch = async (body: Record<string, unknown>) => {
    setErr(null); setBusy(true);
    try { onData(await call('PATCH', { id: set.id, ...body })); return true; }
    catch (x) { setErr((x as Error).message); return false; } finally { setBusy(false); }
  };
  async function remove() {
    if (!window.confirm(`Delete "${set.name}"? Its API key and account IDs are removed from Arcium. This cannot be undone.`)) return;
    setBusy(true);
    try { onData(await call('DELETE', { id: set.id })); } catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  return (
    <article className={s.card} aria-label={set.name}>
      <header className={s.cardHead}>
        <div>
          <h2>{set.name}</h2>
          <div className={s.sub}><b>{set.broker}</b><span className={`${s.badge} ${set.environment === 'live' ? s.badgeLive : ''}`}>{set.environment}</span>
            <span className={s.muted}>updated {new Date(set.updated_at).toLocaleString()}</span></div>
        </div>
        <button type="button" className={s.danger} onClick={remove} disabled={busy}>Delete set</button>
      </header>

      {([['api_key', 'API key'], ...EXTRAS] as ['api_key' | Extra, string][]).map(([x, label]) => {
        const h = x === 'api_key' ? set.key_hint : set.extra_hints?.[x] ?? null;
        return (
          <section key={x} className={s.row}>
            <span className={s.rowLabel}>{label}</span>
            {replacing === x ? (
              <form className={s.inline} onSubmit={async e => { e.preventDefault(); if (await patch({ [x]: key.trim() })) { setKey(''); setReplacing(null); } }}>
                <KeyInput value={key} onChange={setKey} placeholder={`Paste the ${h ? 'new ' : ''}${label.toLowerCase()}`} label={label} autoFocus />
                <button className={s.primary} type="submit" disabled={busy || !key.trim()}>Save</button>
                <button className={s.ghost} type="button" onClick={() => { setReplacing(null); setKey(''); }}>Cancel</button>
              </form>
            ) : (<>
              {h ? <code className={s.mono}>{h}</code> : <span className={s.muted}>{x === 'api_key' ? 'none' : 'not set (optional)'}</span>}
              <button type="button" className={s.ghost} disabled={busy} onClick={() => { setKey(''); setReplacing(x); }}>{h ? 'Edit' : 'Add'}</button>
              {h && x !== 'api_key' && <button type="button" className={s.ghost} disabled={busy}
                onClick={() => window.confirm(`Clear the ${label.toLowerCase()} from "${set.name}"?`) && patch({ clear: [x] })}>Clear</button>}
            </>)}
          </section>
        );
      })}

      <section className={s.row}>
        <span className={s.rowLabel}>Accounts</span>
        <div className={s.grow}>
          {set.accounts.length ? (
            <ul className={s.list}>
              {set.accounts.map(a => (
                <li key={a.key}>
                  {editing?.key === a.key ? (
                    <form className={s.inline} style={{ flex: '1 1 auto', flexWrap: 'wrap' }} onSubmit={async e => {
                      e.preventDefault();
                      if (await patch({ edit_account: a.key, label: editing.label.trim(), ...(editing.id.trim() ? { account_id: editing.id.trim() } : {}) })) setEditing(null);
                    }}>
                      <input className={s.input} style={{ width: 200 }} value={editing.label} autoFocus maxLength={60} aria-label="Account name"
                        placeholder="Name (optional)" onChange={e => setEditing({ ...editing, label: e.target.value })} />
                      <input className={`${s.input} ${s.mono}`} style={{ width: 240 }} value={editing.id} maxLength={64} aria-label="Account number"
                        placeholder={`Account number (keep ${a.hint})`} autoComplete="off" spellCheck={false}
                        onChange={e => setEditing({ ...editing, id: e.target.value })} />
                      <button className={s.primary} type="submit" disabled={busy}>Save</button>
                      <button className={s.ghost} type="button" onClick={() => setEditing(null)}>Cancel</button>
                    </form>
                  ) : <>
                    <span className={s.acctName}>{a.label}</span>
                    <code className={s.mono}>{a.hint}</code>
                    <button type="button" className={s.ghost} disabled={busy}
                      onClick={() => setEditing({ key: a.key, label: a.label.startsWith('Account ••••') ? '' : a.label, id: '' })}>Edit</button>
                    <button type="button" className={s.ghost} disabled={busy}
                      onClick={() => window.confirm(`Remove ${a.label}? Engines linked to it are unlinked; use Edit to change its number instead.`) && patch({ remove_account: a.key })}>Remove</button>
                  </>}
                </li>
              ))}
            </ul>
          ) : <p className={s.muted} style={{ margin: 0 }}>No account IDs yet.</p>}
          {adding ? (
            <form onSubmit={async e => { e.preventDefault(); if (await patch({ add_accounts: adding.filter(r => r.id.trim()) })) setAdding(null); }}>
              <AccountRows rows={adding} setRows={setAdding} />
              <div className={s.actions}>
                <button className={s.primary} type="submit" disabled={busy || !adding.some(r => r.id.trim())}>Add</button>
                <button className={s.ghost} type="button" onClick={() => setAdding(null)}>Cancel</button>
              </div>
            </form>
          ) : <button type="button" className={s.ghost} onClick={() => setAdding([{ id: '', label: '' }])}>+ Add account ID</button>}
        </div>
      </section>

      {err && <p className={s.err}>{err}</p>}
    </article>
  );
}

export default function BrokerSets({ username }: { username: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const load = useCallback(() => { call('GET').then(d => { setData(d); setCreating(c => c || !d.sets.length); }).catch(e => setErr((e as Error).message)); }, []);
  useEffect(() => { load(); }, [load]);
  const merge = (d: Data) => setData(prev => prev ? { ...prev, sets: d.sets } : prev);
  return (
    <main className={s.page}>
      <div className={s.top}>
        <Link href="/hq" className={s.back}>← Back to the workspace</Link>
        <span className={s.muted}>{username}</span>
      </div>
      <header className={s.head}>
        <div>
          <h1>Brokerage accounts</h1>
          <p className={s.muted}>Your broker API sets: the broker, practice or live, the API key and the account IDs. Keys are encrypted and never shown again.
            Link an engine to one of these accounts from its card in the Engine Hangar.</p>
        </div>
        {data && !creating && <button className={s.primary} onClick={() => setCreating(true)}>+ New broker API set</button>}
      </header>
      {err && <p className={s.err}>{err}</p>}
      {!data && !err && <p className={s.muted}>Loading…</p>}
      {data && !data.can_store && <p className={s.warn}>Key storage is not set up on this site, so sets cannot be saved yet.</p>}
      {data && creating && <NewSet data={data} onSaved={d => { merge(d); setCreating(false); }} onCancel={() => setCreating(false)} />}
      {data && data.sets.map(set => <SetCard key={set.id} set={set} onData={merge} />)}
      {data && !data.sets.length && !creating && <p className={s.muted}>No broker API sets yet.</p>}
    </main>
  );
}
