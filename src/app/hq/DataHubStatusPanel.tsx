'use client';

import { useCallback, useEffect, useState } from 'react';

// Data Hub status: the hub inside the Arcium controller. Its workloads (containers), the hub's own status,
// restart and logs. Everything goes through /api/admin/datahub/controller.

interface Workload { workload: string; container?: string; state: string; pid?: number | null; started?: string; restarts?: number }
interface Instance {
  user: string; device: string; version: string; at: string; functions: string[]; workloads: Workload[];
  hub: { ok: boolean; output: string } | null; error?: string;
}

const API = '/api/admin/datahub/controller';

export default function DataHubStatusPanel() {
  const [instances, setInstances] = useState<Instance[] | null>(null);
  const [pick, setPick] = useState(0);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [out, setOut] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await fetch(API, { cache: 'no-store' });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? r.statusText);
      setInstances(d.instances); setErr('');
    } catch (e) { setErr((e as Error).message); }
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- polls the controller (load sets state after its fetch)
  useEffect(() => { load(); const t = setInterval(load, 15_000); return () => clearInterval(t); }, [load]);

  const inst = instances?.[pick];
  const run = async (label: string, fn: string, args: Record<string, unknown> = {}) => {
    if (!inst) return;
    setBusy(label); setOut('');
    const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user: inst.user, device: inst.device, fn, args }) }).then(x => x.json());
    setBusy('');
    const res = r.result as { output?: string } | string[] | undefined;
    setOut(!r.ok ? `Error: ${r.error}` : Array.isArray(res) ? res.join('\n')
      : typeof res?.output === 'string' ? res.output : JSON.stringify(res, null, 2));
    load();
  };

  if (err && !instances) return <div className="m-card" style={{ marginBottom: 12 }}><p className="m-error">{err}</p></div>;
  if (!instances) return <div className="m-card" style={{ marginBottom: 12 }}><p className="m-muted">Loading…</p></div>;
  if (!instances.length) return (
    <div className="m-card" style={{ marginBottom: 12 }}>
      <h2 style={{ margin: "0 0 8px", fontSize: 16 }}>Data Hub status</h2>
      <p className="m-muted">No controller is running the Data Hub app. Turn on <code>datahub</code> in a controller&apos;s apps.json.</p>
    </div>
  );

  return (
    <>
      <div className="m-card" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: "0 0 8px", fontSize: 16 }}>Data Hub status {instances.length > 1 && (
          <select value={pick} onChange={e => setPick(+e.target.value)} style={{ marginLeft: 10 }}>
            {instances.map((i, n) => <option key={n} value={n}>{i.user} / {i.device}</option>)}
          </select>)}
        </h2>
        <p className="m-muted">{inst!.user} / {inst!.device} · controller app {inst!.version}{err && <> · <span className="m-error">{err}</span></>}</p>
        <table className="m-table">
          <thead><tr><th>Workload</th><th>State</th><th>Restarts</th><th></th></tr></thead>
          <tbody>{inst!.workloads.map(w => {
            const part = w.workload.split('.').pop()!;
            return (
              <tr key={w.workload}>
                <td>{w.workload}</td><td>{w.state}</td><td>{w.restarts ?? '-'}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="m-btn" disabled={!!busy} onClick={() => run('restart', 'restart', { part })}>Restart</button>{' '}
                  <button className="m-btn" disabled={!!busy} onClick={() => run('logs', 'logs', { part, lines: 200 })}>Logs</button>
                </td>
              </tr>);
          })}</tbody>
        </table>
      </div>
      <div className="m-card" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: "0 0 8px", fontSize: 16 }}>Hub</h2>
        {inst!.error ? <p className="m-error">{inst!.error}</p>
          : <pre style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{inst!.hub?.output ?? '-'}</pre>}
      </div>
      {(busy || out) && (
        <div className="m-card" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: "0 0 8px", fontSize: 16 }}>{busy ? `${busy}…` : 'Output'}</h2>
          <pre style={{ whiteSpace: 'pre-wrap', maxHeight: 480, overflow: 'auto', margin: 0 }}>{out}</pre>
        </div>)}
    </>
  );
}
