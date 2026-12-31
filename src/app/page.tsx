'use client';

// Sign in: one Arcium account for the app and every hub, three ways in.
//   Sign in   a real account: the workspace once the owner has granted it access, its user dashboard (/home) until then
//   Demo user a simulated user profile for this session: a throwaway test session on simulated systems, with its own
//             data, functions and settings, deleted when it ends (src/lib/demo.ts)
//   Admin     the owner: the admin dashboard (the Admin button at the bottom: the owner's passkey)
// Already signed in, or after signing in, go to ?next (a page of this site, or a hub page) or /hq, the home workspace
// of the new frontend (src/app/hq/). The old workspace (/w) is still there, no longer the landing.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AuthCard, BASE, Shell, postJson, useSiteInfo } from './_public/Shell';
import { AdminKeySignIn, SignInForm } from './_public/SignInForm';
import t from './_public/theme.module.css';
import { safeHubNext } from '@/lib/hub-origins';

function landing(): string {
  const next = new URLSearchParams(window.location.search).get('next');
  if (next && /^\/(?![/\\])/.test(next)) return `${BASE}${next}`;
  return safeHubNext(next, window.location.protocol === 'https:') ?? `${BASE}/hq?start=1`;   // the default workspace (Home until another is ticked)
}

export default function SignInPage() {
  const info = useSiteInfo();
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(`${BASE}/api/sso/me`).then(r => (r.ok ? r.json() : null)).then(me => {
      if (me) window.location.href = landing();
    }).catch(() => {});
  }, []);

  async function startTestSession() {
    setError('');
    setStarting(true);
    const { ok, data } = await postJson('/api/demo/start', {});
    if (!ok) { setStarting(false); setError(data.error ?? 'Could not start a simulated session.'); return; }
    window.location.href = `${BASE}/hq?start=1`;   // the default workspace (Home for a new demo user)
  }

  return (
    <Shell actions={<><Link className={t.btn} href="/funds">Arcium Engine Funds</Link> <Link className={t.btn} href="/about">About</Link></>}>
      <AuthCard title="Sign in" intro="One Arcium account for every Arcium site. Admin takes the owner to the admin dashboard; an account signs in to its dashboard, which shows the functions it can use.">
        <SignInForm onSignedIn={() => { window.location.href = landing(); }} />
        {info?.signup_open && <div className={t.links}><span>No account yet? <Link href="/signup">Create an account</Link></span></div>}
        {info?.test_sessions && (
          <div className={t.links} style={{ display: 'block', marginTop: 18 }}>
            <p style={{ margin: '0 0 8px' }}>No account? Explore as a demo user: simulated silos, models, engines and their
              equity, the Portfolio Maker, and your own settings, for this session only (deleted after {info.test_session_hours ?? 2} hours
              or when you sign out).</p>
            <button type="button" className={t.btn} onClick={startTestSession} disabled={starting}>
              {starting ? 'Starting…' : 'Demo user'}
            </button>
            <div className={t.error} role="alert">{error}</div>
          </div>
        )}
        <AdminKeySignIn onSignedIn={() => { window.location.href = landing(); }} />
        {/* the Arcium Alarm phone app (Android APK, served by the www site from the server's downloads folder) */}
        <div className={t.links} style={{ display: 'block', marginTop: 18 }}>
          <p style={{ margin: '0 0 8px' }}><b>Arcium Alarm</b> for Android: wakes you a set time before your first Google
            Calendar event of the day (2 hours by default) and calls bedtime a set time before that (9 hours by default).
            Your calendar sets the time.</p>
          <a className={t.btn} href="https://www.arciumsignals.com/download/alarm" download>Download Arcium Alarm (Android)</a>
        </div>
        <div className={t.links}><Link href="/about">About Arcium Signals</Link></div>
      </AuthCard>
    </Shell>
  );
}
