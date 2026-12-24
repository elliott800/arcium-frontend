'use client';

// Control panel > Machines > Access (owner): which accounts may use each Arcium controller machine. A granted
// account sees that controller in the Silo and Engine Hangar panels' drop-downs and may send it commands; the owner
// uses every controller without a grant (/api/admin/machines/access).
import { useState } from 'react';
import { Notice, useJson } from '@/ui/kit';

interface Grant { machine_name: string; username: string; granted_by: string | null; granted_at: string }
interface AccessData { machines: string[]; users: { username: string; email: string }[]; grants: Grant[] }

export default function MachineAccess() {
  const { data, error, reload } = useJson<AccessData>('/api/admin/machines/access');
  const [adding, setAdding] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function set(machine: string, username: string, on: boolean) {
    if (!on && !window.confirm(`Take away ${username}'s access to ${machine}?`)) return;
    const r = await fetch('/api/admin/machines/access', {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ machine_name: machine, username, on }),
    });
    const d = await r.json().catch(() => ({}));
    setMsg(r.ok ? { ok: true, text: `${on ? 'Granted' : 'Took away'} ${username}'s access to ${machine}.` } : { ok: false, text: d.error || 'Could not change access.' });
    if (on) setAdding(a => ({ ...a, [machine]: '' }));
    reload();
  }

  return (
    <section className="m-card" style={{ marginTop: 16 }}>
      <h2 style={{ marginTop: 0 }}>Access</h2>
      <p className="m-muted">Accounts granted a controller see it in the Silo and Engine Hangar panels and may send it commands. You use every controller.</p>
      <Notice msg={msg} />
      {error && <p className="m-error">{error}</p>}
      {data && !data.machines.length && <div className="m-empty">No controller machines are registered yet.</div>}
      {data?.machines.map(machine => {
        const granted = data.grants.filter(g => g.machine_name === machine);
        const others = data.users.filter(u => !granted.some(g => g.username === u.username));
        return (
          <div key={machine} style={{ padding: '10px 0', borderTop: '1px solid var(--m-line, #e5e5e5)' }}>
            <b>{machine}</b>
            <div className="m-row" style={{ flexWrap: 'wrap', gap: 6, margin: '6px 0' }}>
              {granted.length ? granted.map(g => (
                <span key={g.username} className="m-badge" title={`granted ${g.granted_at}${g.granted_by ? ` by ${g.granted_by}` : ''}`}>
                  {g.username}{' '}
                  <button type="button" className="fx-x" aria-label={`Take away ${g.username}'s access to ${machine}`} onClick={() => set(machine, g.username, false)}>×</button>
                </span>
              )) : <span className="m-muted" style={{ fontSize: 12.5 }}>Only you.</span>}
            </div>
            {others.length > 0 && (
              <div className="m-row" style={{ gap: 6 }}>
                <select className="m-input" aria-label={`Account to grant ${machine}`} value={adding[machine] ?? ''}
                  onChange={e => setAdding(a => ({ ...a, [machine]: e.target.value }))}>
                  <option value="">Grant an account…</option>
                  {others.map(u => <option key={u.username} value={u.username}>{u.username}{u.email && u.email !== u.username ? ` (${u.email})` : ''}</option>)}
                </select>
                <button type="button" className="m-btn" disabled={!adding[machine]} onClick={() => set(machine, adding[machine], true)}>Grant</button>
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
