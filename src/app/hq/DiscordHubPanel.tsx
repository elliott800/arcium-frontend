'use client';

import { useCallback, useEffect, useState } from 'react';

// The Discord Hub panel: the bot inside the Arcium controller. Start / stop / restart, post to channels,
// the latest admin broadcasts and the bot's log. Everything goes through /api/admin/discordhub.

interface Workload { workload: string; state: string; pid: number | null; started?: string; restarts?: number; cpu?: number; rss_mb?: number }
interface Instance {
  user: string; device: string; version: string; at: string; functions: string[]; workloads: Workload[];
  status: { workloads: Workload[]; post_blasts: boolean; blasts: { topic: string; payload: { text?: string; targets?: string[] }; received: string }[] } | null;
  error?: string;
}

const API = '/api/admin/discordhub';


async function call(inst: Instance, fn: string, args: Record<string, unknown> = {}) {
  const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user: inst.user, device: inst.device, fn, args }) });
  return r.json() as Promise<{ ok: boolean; result?: unknown; error?: string }>;
}

const ago = (iso?: string) => {
  if (!iso) return '-';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  return s < 90 ? `${Math.round(s)}s ago` : s < 5400 ? `${Math.round(s / 60)}m ago` : `${Math.round(s / 3600)}h ago`;
};

export default function DiscordHubPanel() {
  const [instances, setInstances] = useState<Instance[] | null>(null);
  const [pick, setPick] = useState(0);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [out, setOut] = useState('');
  const [log, setLog] = useState<string[]>([]);
  const [targets, setTargets] = useState('');
  const [message, setMessage] = useState('');
  const [dry, setDry] = useState(true);

  const load = useCallback(async () => {
    try {
      const r = await fetch(API, { cache: 'no-store' });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? r.statusText);
      setInstances(d.instances); setErr('');
    } catch (e) { setErr((e as Error).message); }
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- polls the controller (load sets state after its fetch)
  useEffect(() => { load(); const t = setInterval(load, 10_000); return () => clearInterval(t); }, [load]);

  const inst = instances?.[pick];
  const run = async (label: string, fn: string, args: Record<string, unknown> = {}) => {
    if (!inst) return;
    setBusy(label); setOut('');
    const r = await call(inst, fn, args);
    setBusy('');
    if (fn === 'logs' && r.ok) setLog(r.result as string[]);
    else if (fn === 'channels' && r.ok) setOut((r.result as { output: string }).output);
    else setOut(r.ok ? JSON.stringify(r.result, null, 2) : `Error: ${r.error}`);
    load();
  };

  if (err && !instances) return <div className="m-card" style={{ marginBottom: 12 }}><p className="m-error">{err}</p></div>;
  if (!instances) return <div className="m-card" style={{ marginBottom: 12 }}><p className="m-muted">Loading…</p></div>;
  if (!instances.length) return (
    <div className="m-card" style={{ marginBottom: 12 }}>
      <h2 style={{ margin: "0 0 8px", fontSize: 16 }}>Discord Hub</h2>
      <p className="m-muted">No controller is running the Discord Hub app. Turn on <code>discordhub</code> in a controller&apos;s apps.json.</p>
    </div>
  );

  const bot = inst?.status?.workloads.find(w => w.workload.endsWith('.bot')) ?? inst?.workloads.find(w => w.workload.endsWith('.bot'));
  const running = bot?.state === 'running';

  return (
    <>
      <div className="m-card" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: "0 0 8px", fontSize: 16 }}>Discord Hub {instances.length > 1 && (
          <select value={pick} onChange={e => setPick(+e.target.value)} style={{ marginLeft: 10 }}>
            {instances.map((i, n) => <option key={n} value={n}>{i.user}/{i.device}</option>)}
          </select>)}</h2>
        {err && <p className="m-error">{err}</p>}
        <div className="m-grid">
          <div className="m-card"><span className="m-muted" style={{ display: "block" }}>Bot</span>
            <span className="m-num" style={{ color: running ? 'var(--c-22c55e, #22c55e)' : 'var(--c-ef4444)' }}>{bot?.state ?? 'unknown'}</span>
            <span className="m-muted" style={{ display: "block", fontSize: 12 }}>{bot?.pid ? `pid ${bot.pid} · started ${ago(bot.started)}` : inst?.error ?? 'not running'}</span></div>
          <div className="m-card"><span className="m-muted" style={{ display: "block" }}>Device</span>
            <span className="m-num" style={{ fontSize: 18 }}>{inst?.device}</span>
            <span className="m-muted" style={{ display: "block", fontSize: 12 }}>controller {inst?.version} · seen {ago(inst?.at)}</span></div>
          <div className="m-card"><span className="m-muted" style={{ display: "block" }}>Load</span>
            <span className="m-num" style={{ fontSize: 18 }}>{bot?.cpu ?? 0}% · {bot?.rss_mb ?? 0} MB</span>
            <span className="m-muted" style={{ display: "block", fontSize: 12 }}>{bot?.restarts ? `${bot.restarts} restarts` : 'no restarts'}</span></div>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          {running
            ? <><button className="m-btn" disabled={!!busy} onClick={() => run('stop', 'stop')}>Stop bot</button>
                <button className="m-btn" disabled={!!busy} onClick={() => run('restart', 'restart')}>Restart bot</button></>
            : <button className="m-btn" disabled={!!busy} onClick={() => run('start', 'start')}>Start bot</button>}
          <button className="m-btn" disabled={!!busy} onClick={() => run('logs', 'logs', { lines: 120 })}>Logs</button>
          <button className="m-btn" disabled={!!busy} onClick={() => run('channels', 'channels')}>Channels</button>
          <a className="m-btn" href="/hub/discord/admin/tips" target="_blank" rel="noopener">Tips &amp; channels admin</a>
          {busy && <span className="m-muted">{busy}…</span>}
        </div>
      </div>

      <div className="m-card" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: "0 0 8px", fontSize: 16 }}>Post to channels</h2>
        <p className="m-muted">Targets are channel or thread names, ids, or groups like <code>@all</code>, separated by spaces or commas.</p>
        <div className="m-form" style={{ display: 'grid', gap: 8 }}>
          <input value={targets} onChange={e => setTargets(e.target.value)} placeholder="chat @m30" />
          <textarea value={message} onChange={e => setMessage(e.target.value)} rows={4} placeholder="Message" />
          <label className="m-muted"><input type="checkbox" checked={dry} onChange={e => setDry(e.target.checked)} /> Dry run (show what would be sent)</label>
          <div><button className="m-btn" disabled={!!busy || !targets.trim() || !message.trim()}
            onClick={() => run('posting', 'post', { targets, message, dry_run: dry })}>{dry ? 'Preview' : 'Post'}</button></div>
        </div>
      </div>

      {(out || log.length > 0) && (
        <div className="m-card" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: "0 0 8px", fontSize: 16 }}>{log.length && !out ? 'Bot log' : 'Result'}</h2>
          <pre style={{ maxHeight: 360, overflow: 'auto', fontSize: 12, whiteSpace: 'pre-wrap' }}>{out || log.join('\n')}</pre>
        </div>
      )}

      <div className="m-card" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: "0 0 8px", fontSize: 16 }}>Admin broadcasts</h2>
        {inst?.status?.blasts?.length ? (
          <div className="m-table-wrap"><table className="m-table"><thead><tr><th>Received</th><th>Topic</th><th>Targets</th><th>Text</th></tr></thead>
            <tbody>{[...inst.status.blasts].reverse().map((b, n) => (
              <tr key={n}><td>{ago(b.received)}</td><td>{b.topic}</td><td>{(b.payload.targets ?? []).join(' ')}</td>
                <td style={{ whiteSpace: 'normal' }}>{b.payload.text ?? ''}</td></tr>))}</tbody></table></div>
        ) : <p className="m-muted">None received yet.</p>}
      </div>
    </>
  );
}
