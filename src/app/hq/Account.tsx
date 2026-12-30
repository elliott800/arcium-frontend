'use client';

// /hq "Account" window: who is signed in, the Arcium keys (passkeys) that sign this person in with one click (the
// Admin button on the sign-in page), and a link to the full account page (/w/account.profile: details, Data Hub keys).
//
//   API   GET /api/sso/me · the passkey routes through src/app/_public/passkey.ts

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { deviceName, passkeyList, passkeyRemove, passkeySave, passkeysSupported } from '@/app/_public/passkey';
import s from './hq.module.css';

interface Me { username: string; display_name?: string; email: string; role: string }
type Key = Awaited<ReturnType<typeof passkeyList>>[number];

const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'never';

export default function Account() {
  const [me, setMe] = useState<Me | null | 'out'>(null);
  const [keys, setKeys] = useState<Key[]>([]);
  const [supported, setSupported] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const loadKeys = useCallback(() => { passkeyList().then(setKeys); }, []);
  useEffect(() => {
    let live = true;
    fetch('/api/sso/me').then(r => (r.ok ? r.json() : 'out')).then(d => { if (live) setMe(d); }).catch(() => live && setMe('out'));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the browser's support is only known after mount
    setSupported(passkeysSupported());
    loadKeys();
    return () => { live = false; };
  }, [loadKeys]);

  async function save() {
    setBusy(true); setMsg(null);
    const { ok, data } = await passkeySave(deviceName());
    setBusy(false);
    if (!ok) { if (data.error) setMsg({ ok: false, text: data.error }); return; }
    setMsg({ ok: true, text: data.approved
      ? 'Saved and approved. Next time, press Admin on the sign-in page.'
      : 'Saved. Next time, press Admin on the sign-in page.' });
    loadKeys();
  }

  async function remove(k: Key) {
    if (!window.confirm(`Remove the key "${k.name}"? That device will need your password again.`)) return;
    if (await passkeyRemove(k.id)) loadKeys();
  }

  if (me === null) return <div className={s.prose}><p className={s.muted}>Loading…</p></div>;
  if (me === 'out') {
    return (
      <div className={s.prose}>
        <h1>Account</h1>
        <p className={s.muted}>This session has no Arcium account (a test session). Sign in with your username and
          password to manage your account and save a key.</p>
      </div>
    );
  }
  return (
    <div className={s.prose}>
      <h1>Account</h1>
      <p>Signed in as <strong>{me.display_name || me.username}</strong>{me.role === 'admin' ? ' (admin)' : ''}.</p>
      <h2 className={s.acctH2}>Arcium keys</h2>
      <p className={s.muted}>Save a key in this device’s password manager (Google Password Manager in Chrome, Windows
        Hello, iPhone, 1Password). Then the <strong>Admin</strong> button on the sign-in page signs you in with one
        click.{me.role === 'admin' ? ' A key saved here, signed in as admin, is approved for admin at once.' : ''}</p>
      <p>
        {supported
          ? <button type="button" className={s.btn} onClick={save} disabled={busy}>
              {busy ? 'Waiting for your device…' : 'Save a passkey on this device'}</button>
          : <span className={s.muted}>This browser can’t hold keys. Try Chrome, Edge or Safari.</span>}
        {msg && <span className={msg.ok ? s.acctOk : s.acctErr}> {msg.text}</span>}
      </p>
      {keys.length > 0 && (
        <ul className={s.acctKeys}>
          {keys.map(k => (
            <li key={k.id}>
              <span>{k.name} <small className={s.muted}>· saved {day(k.created_at)} · last used {day(k.last_used_at)}
                {me.role === 'admin' && !k.admin_approved ? ' · waiting for admin approval' : ''}</small></span>
              <button type="button" className={s.btnGhost} onClick={() => remove(k)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      <p className={s.muted}><Link href="/w/account.profile">Your details, phone and Data Hub keys</Link></p>
    </div>
  );
}
