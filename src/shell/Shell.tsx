'use client';

// The workspace shell (every /w page): a top bar, a slim bar docked to any edge, a side panel with the dashboard
// menu, and the open dashboards as tabs. Everything it lists comes from src/modules/registry.ts; the arrangement is
// saved to the user's preferences (src/shell/prefs.ts).
//
//   top     far left: the person's name and account menu · far right: the workspace menu (Home, their own
//           workspaces, ✓ marks the one signing in opens; save as, delete)
//   bar     ☰ shows or hides the panel · the logo goes to the workspace home
//   panel   Dashboards: open one; "Choose what the menu lists" sets the menu from a checklist; where the bar sits
//   main    the tabs, then the open dashboard
//
// Signing in lands on /w?start=1: the shell then opens the default workspace.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { ModuleInfo } from '@/modules/registry';
import { DEFAULT_PREFS, HOME, HOME_TABS, readPrefs, type Dock, type Layout, type WorkspacePrefs } from './prefs';

interface Me { username: string; role: string; display_name?: string }

const layoutOf = (p: WorkspacePrefs): Layout => ({ dock: p.dock, menu: p.menu, tabs: p.tabs });

const DOCKS: { value: Dock; label: string }[] = [
  { value: 'left', label: 'Left' }, { value: 'right', label: 'Right' },
  { value: 'top', label: 'Top' }, { value: 'bottom', label: 'Bottom' },
];

export default function Shell({ me, modules, initial, children }: {
  me: Me; modules: ModuleInfo[]; initial: unknown; children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();

  // ── state: the arrangement (only dashboards this person may open survive a load) ──
  const known = useMemo(() => new Map(modules.map(m => [m.id, m])), [modules]);
  const clean = useCallback((p: WorkspacePrefs): WorkspacePrefs => ({
    ...p, tabs: p.tabs.filter(id => known.has(id)), menu: p.menu && p.menu.filter(id => known.has(id)),
  }), [known]);
  const [prefs, setPrefs] = useState<WorkspacePrefs>(() => clean(readPrefs(initial ?? DEFAULT_PREFS)));
  const [editing, setEditing] = useState(false);
  const [account, setAccount] = useState(false);
  const [wsMenu, setWsMenu] = useState(false);
  const active = pathname.startsWith('/w/') ? decodeURIComponent(pathname.slice(3).split('/')[0]) : '';
  const title = (id: string) => known.get(id)?.title ?? id;

  // ── saving: debounced, whenever the arrangement changes ──
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const t = setTimeout(() => {
      fetch('/api/user-preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: prefs }) }).catch(() => {});
    }, 600);
    return () => clearTimeout(t);
  }, [prefs]);

  // The dashboard on screen is always one of the tabs.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- follows the URL, which changes outside React
    if (active && known.has(active) && !prefs.tabs.includes(active)) setPrefs(p => ({ ...p, tabs: [...p.tabs, active] }));
  }, [active, known, prefs.tabs]);

  // ── the menu: dashboards by group, filtered by the checklist ──
  const menuIds = prefs.menu ?? modules.map(m => m.id);
  const groups = useMemo(() => {
    const out = new Map<string, ModuleInfo[]>();
    for (const m of modules) out.set(m.group, [...(out.get(m.group) ?? []), m]);
    return [...out.entries()];
  }, [modules]);

  // ── actions ──
  const open = (id: string) => { if (id) router.push(`/w/${encodeURIComponent(id)}`); };
  const close = (id: string) => {
    const tabs = prefs.tabs.filter(t => t !== id);
    setPrefs(p => ({ ...p, tabs }));
    if (id === active) router.push(tabs.length ? `/w/${encodeURIComponent(tabs[tabs.length - 1])}` : '/w');
  };
  const toggleMenu = (id: string) => setPrefs(p => {
    const cur = p.menu ?? modules.map(m => m.id);
    return { ...p, menu: cur.includes(id) ? cur.filter(x => x !== id) : modules.map(m => m.id).filter(x => x === id || cur.includes(x)) };
  });
  // Enter a workspace: Home opens Arcium's dashboards on the workspace home; a saved one, its own arrangement.
  // The one being left keeps its arrangement if it is the person's own.
  const enter = useCallback((from: WorkspacePrefs, name: string, replace = false) => {
    const saved = from.current in from.saved ? { ...from.saved, [from.current]: layoutOf(from) } : from.saved;
    const l: Layout = name in saved ? saved[name] : { ...layoutOf(from), tabs: HOME_TABS };
    const next = clean({ ...from, ...l, saved, current: name in saved ? name : HOME });
    setPrefs(next);
    const to = next.current !== HOME && next.tabs.length ? `/w/${encodeURIComponent(next.tabs[0])}` : '/w';
    if (replace) router.replace(to); else router.push(to);
  }, [clean, router]);
  const switchTo = (name: string) => { setWsMenu(false); enter(prefs, name); };
  const makeDefault = (name: string) => setPrefs(p => ({ ...p, default: name }));
  const saveAs = () => {
    setWsMenu(false);
    const name = window.prompt('Save this workspace as:', prefs.current === HOME ? '' : prefs.current)?.trim().slice(0, 40);
    if (!name) return;
    if (name.toLowerCase() === HOME.toLowerCase()) { window.alert(`"${HOME}" is Arcium's workspace; choose another name.`); return; }
    setPrefs(p => ({ ...p, current: name, saved: { ...p.saved, [name]: layoutOf(p) } }));
  };
  const remove = () => {
    setWsMenu(false);
    if (!window.confirm(`Delete the workspace "${prefs.current}"?`)) return;
    const saved = { ...prefs.saved }; delete saved[prefs.current];
    enter({ ...prefs, saved, default: prefs.default === prefs.current ? HOME : prefs.default, current: HOME }, HOME);
  };

  // Signing in (/w?start=1): open the default workspace.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !new URLSearchParams(window.location.search).has('start')) return;
    started.current = true;
    enter(prefs, prefs.default, true);
  }, [enter, prefs]);
  const signOut = async () => {
    await fetch('/api/logout', { method: 'POST' }).catch(() => {});
    window.location.href = '/';
  };

  const workspaces = [HOME, ...Object.keys(prefs.saved)];
  const name = me.display_name || me.username;

  return (
    <div className={`ws ws-dock-${prefs.dock}${prefs.panel ? ' ws-panel-open' : ''}`}>
      {/* ── top: the account on the far left, the workspace menu on the far right ── */}
      <header className="ws-top">
        <div className="ws-account">
          <button type="button" className="ws-who" aria-haspopup="menu" aria-expanded={account}
            onClick={() => { setAccount(a => !a); setWsMenu(false); }}>
            <span className="ws-icon ws-avatar" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
            <span className="ws-who-name">{name}</span><span aria-hidden="true">▾</span>
          </button>
          {account && (
            <div className="ws-pop" role="menu">
              <div className="ws-pop-head">{name}</div>
              <button type="button" role="menuitem" onClick={() => { setAccount(false); open('account.profile'); }}>Your account</button>
              <button type="button" role="menuitem" onClick={signOut}>Sign out</button>
            </div>
          )}
        </div>
        <span className="ws-grow" />
        <div className="ws-workspaces">
          <button type="button" className="ws-who" aria-haspopup="menu" aria-expanded={wsMenu}
            onClick={() => { setWsMenu(w => !w); setAccount(false); }}>
            <span className="ws-label">Workspace</span><span className="ws-who-name">{prefs.current}</span><span aria-hidden="true">▾</span>
          </button>
          {wsMenu && (
            <div className="ws-pop" role="menu">
              <div className="ws-pop-head">Open a workspace · ✓ opens when you sign in</div>
              {workspaces.map(w => (
                <div key={w} className={`ws-ws-row${w === prefs.current ? ' on' : ''}`}>
                  <button type="button" role="menuitemradio" aria-checked={w === prefs.current} onClick={() => switchTo(w)}>
                    {w}{w === HOME && <small> (Arcium)</small>}
                  </button>
                  <input type="checkbox" checked={prefs.default === w} onChange={() => makeDefault(w)}
                    aria-label={`Open ${w} when signing in`} title="Open this workspace when signing in" />
                </div>
              ))}
              <div className="ws-pop-sep" />
              <button type="button" role="menuitem" onClick={saveAs}>Save as…</button>
              {prefs.current in prefs.saved && <button type="button" role="menuitem" onClick={remove}>Delete “{prefs.current}”</button>}
            </div>
          )}
        </div>
      </header>

      {/* ── bar ── */}
      <nav className="ws-bar" aria-label="Workspace">
        <button type="button" className="ws-icon" aria-expanded={prefs.panel} aria-controls="ws-panel"
          title={prefs.panel ? 'Hide the panel' : 'Show the panel'} onClick={() => setPrefs(p => ({ ...p, panel: !p.panel }))}>☰</button>
        <Link className="ws-brand" href="/w" title="Workspace home">
          <img src="/arcium-signals-card-32.png" alt="Arcium Signals" width={22} height={22} />
        </Link>
      </nav>

      {/* ── panel ── */}
      {prefs.panel && (
        <aside id="ws-panel" className="ws-panel" aria-label="Dashboards and workspaces">
          <section className="ws-section">
            <label className="ws-field">
              <span>Dashboards</span>
              <select className="ws-select" value={menuIds.includes(active) ? active : ''} onChange={e => open(e.target.value)}>
                <option value="">Open a dashboard…</option>
                {groups.map(([g, ms]) => {
                  const shown = ms.filter(m => menuIds.includes(m.id));
                  return shown.length ? (
                    <optgroup key={g} label={g}>
                      {shown.map(m => <option key={m.id} value={m.id}>{m.title}{m.status === 'planned' ? ' (planned)' : ''}</option>)}
                    </optgroup>
                  ) : null;
                })}
              </select>
            </label>
            <button type="button" className="ws-link" aria-expanded={editing} onClick={() => setEditing(e => !e)}>
              {editing ? 'Done' : 'Choose what the menu lists'}
            </button>
            {editing && (
              <div className="ws-check" role="group" aria-label="Dashboards in the menu">
                <div className="ws-check-actions">
                  <button type="button" className="ws-link" onClick={() => setPrefs(p => ({ ...p, menu: null }))}>All</button>
                  <button type="button" className="ws-link" onClick={() => setPrefs(p => ({ ...p, menu: modules.filter(m => m.status === 'live').map(m => m.id) }))}>Built only</button>
                </div>
                {groups.map(([g, ms]) => (
                  <fieldset key={g}>
                    <legend>{g}</legend>
                    {ms.map(m => (
                      <label key={m.id} className="ws-check-row" title={m.summary}>
                        <input type="checkbox" checked={menuIds.includes(m.id)} onChange={() => toggleMenu(m.id)} />
                        <span>{m.title}</span>{m.status === 'planned' && <em>planned</em>}
                      </label>
                    ))}
                  </fieldset>
                ))}
              </div>
            )}
          </section>

          <section className="ws-section">
            <label className="ws-field ws-field-inline">
              <span>Bar</span>
              <select className="ws-select" value={prefs.dock} onChange={e => setPrefs(p => ({ ...p, dock: e.target.value as Dock }))}>
                {DOCKS.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
              </select>
            </label>
          </section>
        </aside>
      )}

      {/* ── main: tabs, then the dashboard ── */}
      <main className="ws-main">
        {prefs.tabs.length > 0 && (
          <div className="ws-tabs" role="tablist" aria-label="Open dashboards">
            {prefs.tabs.map(id => (
              <div key={id} className={`ws-tab${id === active ? ' on' : ''}`} role="presentation">
                <a role="tab" aria-selected={id === active} href={`/w/${encodeURIComponent(id)}`}
                  onClick={e => { e.preventDefault(); open(id); }}>{title(id)}</a>
                <button type="button" aria-label={`Close ${title(id)}`} onClick={() => close(id)}>×</button>
              </div>
            ))}
          </div>
        )}
        <div className="ws-content">{children}</div>
      </main>
    </div>
  );
}
