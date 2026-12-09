'use client';

import { useCallback, useEffect, useState } from 'react';
import './hub-setup.css';

// The set-up prompt, once per sign-in: until the person's Data Hub runs and their Discord Hub is linked to a
// Discord server, both inside the Arcium controller on their own machine, the workspace asks them to set it up.
// "Later" hides it until the next sign-in (sessionStorage). Admins never see it.

interface Hubs {
  admin: boolean; error?: string;
  controller?: { devices: number };
  datahub?: { ok: boolean; device?: string };
  discordhub?: { ok: boolean; device?: string; servers?: { id: string; name: string }[]; reason?: string };
}
const LATER = 'arcium.hubSetup.later';

export default function HubSetup() {
  const [hubs, setHubs] = useState<Hubs | null>(null);
  const [hidden, setHidden] = useState(true);
  const [checking, setChecking] = useState(false);

  const check = useCallback(async () => {
    setChecking(true);
    try {
      const r = await fetch('/api/me/hubs', { cache: 'no-store' });
      if (r.ok) { setHubs(await r.json()); setHidden(false); }
    } finally { setChecking(false); }
  }, []);

  useEffect(() => {
    if (sessionStorage.getItem(LATER)) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only (sessionStorage); check sets state after its fetch
    void check();
  }, [check]);

  if (hidden || !hubs || hubs.admin) return null;
  const devices = hubs.controller?.devices ?? 0, dh = hubs.datahub, dc = hubs.discordhub;
  if (dh?.ok && dc?.ok) return null;

  const later = () => { sessionStorage.setItem(LATER, '1'); setHidden(true); };
  const step = (done: boolean, title: string, body: React.ReactNode) => (
    <li className={`ws-setup-step${done ? ' done' : ''}`}>
      <span className="ws-setup-mark" aria-hidden>{done ? '✓' : '○'}</span>
      <div><strong>{title}</strong><div className="ws-setup-body">{body}</div></div>
    </li>
  );

  return (
    <div className="ws-setup-back" role="dialog" aria-modal="true" aria-labelledby="ws-setup-title">
      <div className="ws-setup">
        <h2 id="ws-setup-title">Set up your Data Hub and Discord Hub</h2>
        <p className="ws-setup-lead">Both run in the Arcium Controller on your own computer. Finish these steps to use them.</p>
        {hubs.error && <p className="ws-setup-warn">{hubs.error}</p>}
        <ol>
          {step(devices > 0, 'Install the Arcium Controller and sign in',
            devices > 0 ? `Connected: ${devices} device${devices === 1 ? '' : 's'}.`
              : <>Install the Arcium Controller desktop app, then sign in with this account in its window
                  (it opens at http://127.0.0.1:7300). The mobile app is not ready yet.</>)}
          {step(!!dh?.ok, 'Data Hub',
            dh?.ok ? `Running on ${dh.device}.`
              : devices > 0 ? <>In the controller window, start the <code>datahub</code> app.</>
              : 'Starts on its own once the controller is signed in.')}
          {step(!!dc?.ok, 'Link your Discord server',
            dc?.ok ? `Linked: ${(dc.servers ?? []).map(s => s.name).join(', ') || dc.device}.`
              : <>Add your Discord bot to your server, then paste the bot&apos;s token next to <code>discordhub</code> in
                  the controller window and press Link. The token stays on your computer.
                  {dc?.reason && <span className="ws-setup-why"> Now: {dc.reason}.</span>}</>)}
        </ol>
        <div className="ws-setup-actions">
          <button type="button" onClick={check} disabled={checking}>{checking ? 'Checking…' : 'Check again'}</button>
          <button type="button" className="ghost" onClick={later}>Later</button>
        </div>
      </div>
    </div>
  );
}
