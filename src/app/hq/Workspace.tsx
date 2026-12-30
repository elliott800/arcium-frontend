'use client';

// /hq: the workspace manager of the new Arcium frontend (the model is ./model.ts, the app windows ./apps.tsx).
//
//   top bar    far left: the workspace menu (Home, Arcium's preset, and the person's own; ✓ is the one signing in
//              opens; new, save as, delete, reset) and the control panel button (four squares in a circle) · far right: the person
//   grid       views split in rows and columns; drag the gaps to resize; each view holds app windows as tabs; its
//              padlock anchors them there (no closing, moving or replacing); an empty view offers an app to open
//   floating   app windows hovering over the grid: move by the title, resize by the corner
//   docking    while a window or a tab is dragged, the view under the pointer shows translucent drop zones: its
//              tab bar or middle adds it there as a tab; a band along a side splits the view; the thin bands along the
//              workspace's own edges add a whole row or column
//   control    every app window: click one to open it, or drag its row into the grid; preset layouts; lock the layout
//
// Signing in lands on /hq?start=1, which opens the default workspace. Everything is saved to the user's preferences.

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { APPS, CONTROL, CONTROL_MODAL, appTitle, isControl } from './apps';
import {
  HOME, PRESETS, applyPreset, blankSpace, dock, float, homeSpace, isLocked, readPrefs, removeView, takeOut,
  updateNode, viewOf, type Node, type Prefs, type Side, type Space, type Split, type View, type Zone,
} from './model';
import { SignOut } from './SignOut';
import s from './hq.module.css';
import HubSetup from './HubSetup';

const SIDES: Side[] = ['n', 's', 'w', 'e'];
// what dropping in each zone does, shown in the zone under the pointer
const DROP: Record<Zone, string> = { c: 'Add as a tab', n: 'Dock above', s: 'Dock below', w: 'Dock left', e: 'Dock right' };
const EDGE: Record<Side, string> = { n: 'Dock along the top', s: 'Dock along the bottom', w: 'Dock down the left', e: 'Dock down the right' };

// ── icons ──
function ControlIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <circle cx="12" cy="12" r="10.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      {[[7, 7], [12.8, 7], [7, 12.8], [12.8, 12.8]].map(([x, y]) => <rect key={`${x}${y}`} x={x} y={y} width="4.2" height="4.2" rx=".8" fill="currentColor" />)}
    </svg>
  );
}
function LockIcon({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d={on ? 'M8 11V7a4 4 0 0 1 8 0v4' : 'M8 11V7a4 4 0 0 1 7.5-2'} />
    </svg>
  );
}

export default function Workspace({ name, initial }: { name: string; initial: unknown }) {
  const [prefs, setPrefs] = useState<Prefs>(() => readPrefs(initial));
  const sp = prefs.spaces[prefs.current];
  const [focus, setFocus] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [whoMenu, setWhoMenu] = useState(false);          // the username menu (top right)
  const [drag, setDrag] = useState<{ app: string; over: string | null } | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const targets = useRef(new Map<string, HTMLElement>());
  const target = (key: string) => (el: HTMLElement | null) => { if (el) targets.current.set(key, el); else targets.current.delete(key); };
  const spRef = useRef(sp);
  useEffect(() => { spRef.current = sp; }, [sp]);

  const update = useCallback((f: (sp: Space) => Space) =>
    setPrefs(p => ({ ...p, spaces: { ...p.spaces, [p.current]: f(p.spaces[p.current]) } })), []);

  // ── signing in (/hq?start=1): the default workspace ──
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('start')) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only (the address)
    setPrefs(p => ({ ...p, current: p.default }));
    window.history.replaceState(null, '', '/hq');
  }, []);

  // ── saving: debounced, whenever anything changes ──
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const t = setTimeout(() => {
      fetch('/api/user-preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hq: prefs }) }).catch(() => {});
    }, 600);
    return () => clearTimeout(t);
  }, [prefs]);

  // ── app windows ──
  // a new floating window cascades from the top left, or to the right of a floating control panel so it never covers it
  const nextSpot = (sp: Space) => {
    const cp = sp.floating.find(f => f.app === CONTROL);
    const n = sp.floating.filter(f => f.app !== CONTROL).length % 6;
    return { x: (cp ? cp.x + cp.w + 16 : 60) + n * 28, y: (cp ? cp.y : 30) + n * 28 };
  };
  const floatApp = (app: string) => update(sp => float(sp, app, nextSpot(sp)));
  const closeApp = (app: string) => update(sp => takeOut(sp, app));
  const activate = (v: View, app: string) => update(sp => updateNode(sp, v.id, n => n.kind === 'view' ? { ...n, active: app } : n));
  /** Opening an app from the control panel's list (a click): show it where it is, else float it. */
  const openApp = (app: string) => {
    const v = viewOf(sp, app);
    if (v) { activate(v, app); setFocus(v.id); return; }
    if (sp.floating.some(f => f.app === app)) update(sp => ({ ...sp, floating: [...sp.floating.filter(f => f.app !== app), sp.floating.find(f => f.app === app)!] }));
    else floatApp(app);
  };
  // ── the control panel as a nav: alone in a panel at an edge of the workspace (a child of the top split, first or
  // last). Its arrow hides it to a strip and shows it again; the arrow points the way it will go.
  const navSide = (): Side | null => {
    const r = sp.root;
    if (r.kind !== 'split') return null;
    const i = r.children.findIndex(c => c.kind === 'view' && c.tabs.length === 1 && c.tabs[0] === CONTROL);
    if (i < 0 || (i !== 0 && i !== r.children.length - 1)) return null;
    return r.dir === 'row' ? (i === 0 ? 'w' : 'e') : (i === 0 ? 'n' : 's');
  };
  const nav = navSide();
  const isNav = (v: View) => !!nav && v.tabs.length === 1 && v.tabs[0] === CONTROL;
  /** The control panel button. With a nav: the first click goes to the nav (showing it if hidden); clicked again
   *  while the nav is in focus, it opens the modal control panel (or brings it to the front): two at most. Without
   *  a nav it never makes a second one: it goes to the control panel there is, or opens one floating. */
  const toggleControl = () => {
    const v = viewOf(sp, CONTROL);
    if (v && nav) {
      if (sp.navHidden || focus !== v.id) {
        if (sp.navHidden) update(sp => ({ ...sp, navHidden: false }));
        activate(v, CONTROL); setFocus(v.id);
        return;
      }
      openApp(CONTROL_MODAL);
      return;
    }
    if (!v && !sp.floating.some(f => f.app === CONTROL) && sp.floating.some(f => f.app === CONTROL_MODAL)) { openApp(CONTROL_MODAL); return; }
    openApp(CONTROL);
  };

  // ── dragging: a floating window by its title, or a tab out of its view (it floats, then follows) ──
  // Targets: 'root|<side>' (the workspace's edge bands), '<view>|bar' (a view's tab bar) and '<view>|view' (the whole
  // view). The result is '<view or root>|<zone>': the bar or a view's middle is 'c' (a tab), the outer quarter
  // nearest a side is that side (a split). A locked view takes new tabs too: its lock keeps what is in it there.
  const hit = (x: number, y: number): string | null => {
    const all = [...targets.current].map(([key, el]) => ({ key, r: el.getBoundingClientRect() }))
      .filter(({ r }) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
    const rank = (k: string) => k.startsWith('root|') ? 0 : k.endsWith('|bar') ? 1 : 2;
    const t = all.sort((a, b) => rank(a.key) - rank(b.key))[0];
    if (!t) return null;
    if (t.key.startsWith('root|')) return t.key;
    const [id, part] = t.key.split('|');
    if (nav && viewOf(spRef.current, CONTROL)?.id === id) return null;   // the nav holds the control panel only
    if (part === 'view') {
      const fx = (x - t.r.left) / t.r.width, fy = (y - t.r.top) / t.r.height;
      const near = ([['w', fx], ['e', 1 - fx], ['n', fy], ['s', 1 - fy]] as [Side, number][]).sort((a, b) => a[1] - b[1])[0];
      if (near[1] < 0.25) return `${id}|${near[0]}`;
    }
    return `${id}|c`;
  };
  const follow = (app: string, offX: number, offY: number) => {
    const st = stage.current!.getBoundingClientRect();
    setDrag({ app, over: null });
    const move = (ev: PointerEvent) => {
      const x = Math.max(-200, Math.min(st.width - 80, ev.clientX - st.left - offX));
      const y = Math.max(0, Math.min(st.height - 30, ev.clientY - st.top - offY));
      update(sp => ({ ...sp, floating: sp.floating.map(f => f.app === app ? { ...f, x, y } : f) }));
      setDrag({ app, over: spRef.current.locked || app === CONTROL_MODAL ? null : hit(ev.clientX, ev.clientY) });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const key = spRef.current.locked || app === CONTROL_MODAL ? null : hit(ev.clientX, ev.clientY);
      setDrag(null);
      if (key) {
        const [where, zone] = key.split('|');
        update(sp => dock(sp, app, where, zone as Zone));
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const titleDown = (app: string, e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    const box = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
    update(sp => ({ ...sp, floating: [...sp.floating.filter(f => f.app !== app), sp.floating.find(f => f.app === app)!] }));  // to the top
    follow(app, e.clientX - box.left, e.clientY - box.top);
  };
  /** Pull an app window out by a tab or by its row in the control panel: once the pointer moves 6px it floats under
   *  the pointer and follows it, to drop on a snap target or anywhere to stay floating. */
  const pull = (app: string, e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const sx = e.clientX, sy = e.clientY;
    const stop = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); };
    const move = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      stop();
      const st = stage.current!.getBoundingClientRect();
      update(sp => float(sp, app, { x: ev.clientX - st.left - 80, y: ev.clientY - st.top - 14 }));
      follow(app, 80, 14);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  };
  const tabDown = (v: View, app: string, e: React.PointerEvent<HTMLElement>) => {
    if (v.locked || sp.locked || (e.target as HTMLElement).closest('[data-act]')) return;
    pull(app, e);
  };
  /** A floating window's size, after its corner is dragged. */
  const resized = (app: string, el: HTMLElement) => {
    const w = el.offsetWidth, h = el.offsetHeight;
    update(sp => ({ ...sp, floating: sp.floating.map(f => f.app === app && (f.w !== w || f.h !== h) ? { ...f, w, h } : f) }));
  };

  // ── resizing the grid: drag the gap between two cells ──
  const gapDown = (n: Split, i: number, e: React.PointerEvent<HTMLElement>) => {
    if (sp.locked) return;
    e.preventDefault();
    const box = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
    const total = n.dir === 'row' ? box.width : box.height;
    const start = n.dir === 'row' ? e.clientX : e.clientY;
    const pair = n.sizes[i] + n.sizes[i + 1];
    const move = (ev: PointerEvent) => {
      const d = ((n.dir === 'row' ? ev.clientX : ev.clientY) - start) / total;
      const a = Math.min(pair - 0.06, Math.max(0.06, n.sizes[i] + d));
      const sizes = n.sizes.map((x, j) => j === i ? a : j === i + 1 ? pair - a : x);
      update(sp => updateNode(sp, n.id, m => m.kind === 'split' ? { ...m, sizes } : m));
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // ── workspaces ──
  const switchTo = (n: string) => { setMenu(false); setFocus(null); setPrefs(p => ({ ...p, current: n })); };
  const askName = (suggest: string) => {
    const n = window.prompt('Name the workspace:', suggest)?.trim().slice(0, 40);
    if (!n) return null;
    if (n.toLowerCase() === HOME.toLowerCase()) { window.alert(`"${HOME}" is Arcium's workspace; choose another name.`); return null; }
    if (n in prefs.spaces && !window.confirm(`Replace the workspace "${n}"?`)) return null;
    return n;
  };
  const saveAs = () => {
    setMenu(false); const n = askName('');
    if (n) setPrefs(p => ({ ...p, current: n, spaces: { ...p.spaces, [n]: p.spaces[p.current] }, saved: { ...p.saved, [n]: p.spaces[p.current] } }));
  };
  const newBlank = () => {
    setMenu(false); const n = askName('');
    if (n) setPrefs(p => { const b = blankSpace(); return { ...p, current: n, spaces: { ...p.spaces, [n]: b }, saved: { ...p.saved, [n]: b } }; });
  };
  /** Save layout: this arrangement becomes the workspace's saved layout, over the one saved before. */
  const saveLayout = () => {
    setMenu(false);
    const had = !!prefs.saved[prefs.current];
    if (!window.confirm(had ? `Save this layout over the saved layout of "${prefs.current}"? The previously saved layout will be replaced.`
      : `Save this layout as the saved layout of "${prefs.current}"?`)) return;
    setPrefs(p => ({ ...p, saved: { ...p.saved, [p.current]: p.spaces[p.current] } }));
  };
  const revert = () => {
    setMenu(false);
    if (!prefs.saved[prefs.current] || !window.confirm(`Go back to the saved layout of "${prefs.current}"? Changes since it was saved are lost.`)) return;
    setFocus(null);
    setPrefs(p => ({ ...p, spaces: { ...p.spaces, [p.current]: p.saved[p.current] } }));
  };
  /** The − in front of a workspace in the menu: delete it (Home, Arcium's preset, stays). */
  const remove = (n: string) => {
    if (n === HOME || !window.confirm(`Delete the workspace "${n}" and its saved layout?`)) return;
    setMenu(false);
    setPrefs(p => {
      const spaces = { ...p.spaces }; delete spaces[n];
      const saved = { ...p.saved }; delete saved[n];
      return { ...p, spaces, saved, current: p.current === n ? HOME : p.current, default: p.default === n ? HOME : p.default };
    });
  };
  const resetHome = () => { setMenu(false); if (window.confirm('Put Home back to Arcium’s layout?')) setPrefs(p => ({ ...p, spaces: { ...p.spaces, [HOME]: homeSpace() } })); };
  const names = [HOME, ...Object.keys(prefs.spaces).filter(n => n !== HOME)];

  // ── what an app window shows ──
  const body = (app: string) => {
    if (!isControl(app)) { const B = APPS.find(a => a.id === app)?.Body; return B ? <B /> : null; }
    return (
      // its shape picks the arrangement (hq.module.css, container queries): a wide, short strip (docked along the top or
      // bottom) is one row that scrolls sideways; anything else (docked left or right, floating) a list that scrolls down
      <div className={s.control}>
        <section className={s.cpGroup}>
        <h3>App windows</h3>
        <ul className={s.cpApps}>
          {APPS.filter(a => !isControl(a.id)).map(a => {
            const v = viewOf(sp, a.id), floating = sp.floating.some(f => f.app === a.id);
            const state = v ? (v.locked ? 'locked in the grid' : 'in the grid') : floating ? 'floating' : '';
            return (
              <li key={a.id} className={v?.locked ? s.appLocked : s.appItem} title={v?.locked ? 'Anchored in a locked view' : 'Click to open, or drag into the workspace'}
                onPointerDown={e => { if (!v?.locked) pull(a.id, e); }}>
                <button type="button" onClick={() => openApp(a.id)}>
                  <strong>{a.title}</strong>{state && <em> {state}</em>}<small>{a.summary}</small>
                </button>
              </li>
            );
          })}
        </ul>
        </section>
        <section className={s.cpGroup}>
        <h3>Layout</h3>
        <div className={s.presets}>
          {PRESETS.map(p => (
            <button key={p.id} type="button" className={s.btnGhost} disabled={sp.locked} onClick={() => update(sp => applyPreset(sp, p.build))}>{p.label}</button>
          ))}
        </div>
        <label className={s.check}>
          <input type="checkbox" checked={sp.locked} onChange={e => update(sp => ({ ...sp, locked: e.target.checked }))} />
          Lock the layout <small>(no snapping, splitting or resizing; windows still float)</small>
        </label>
        </section>
      </div>
    );
  };

  // ── drop zones over a view, while dragging: translucent tiles, the one under the pointer lit and labelled ──
  const preview = (key: string | null | undefined, id: string) =>
    key?.startsWith(`${id}|`) ? <div className={`${s.preview} ${s[`pv_${key.split('|')[1]}`]}`} aria-hidden="true" /> : null;
  const zones = (v: View) => {
    const over = drag?.over?.startsWith(`${v.id}|`) ? drag.over.split('|')[1] as Zone : null;
    return (
      <div className={`${s.zones}${over ? ` ${s.zonesOn}` : ''}`} aria-hidden="true">
        {(['n', 's', 'w', 'e', 'c'] as Zone[]).map(z => (
          <div key={z} data-zone={z} className={`${s.dz} ${s[`dz_${z}`]}${over === z ? ` ${s.dzOn}` : ''}`}>{over === z && DROP[z]}</div>
        ))}
      </div>
    );
  };

  // ── the grid ──
  const ARROW: Record<Side, [string, string]> = { w: ['◀', '▶'], e: ['▶', '◀'], n: ['▲', '▼'], s: ['▼', '▲'] };   // [hide, show]
  const toggleNav = () => update(sp => ({ ...sp, navHidden: !sp.navHidden }));
  const navArrow = (side: Side, hidden: boolean) => (
    <button type="button" className={`${s.icon} ${s.navArrow}`} onClick={toggleNav} aria-expanded={!hidden}
      title={hidden ? 'Show the control panel' : 'Hide the control panel'} aria-label={hidden ? 'Show the control panel' : 'Hide the control panel'}>
      {ARROW[side][hidden ? 1 : 0]}
    </button>
  );

  const renderView = (v: View) => {
    const on = v.active ?? v.tabs[0];
    const free = !v.locked && !sp.locked;
    return (
      <section className={`${s.view}${focus === v.id ? ` ${s.focused}` : ''}${v.locked ? ` ${s.viewLocked}` : ''}`}
        onPointerDownCapture={() => setFocus(v.id)} aria-label={`View: ${v.tabs.map(appTitle).join(', ') || 'empty'}`}
        ref={target(`${v.id}|view`)}>
        <div className={s.viewBar} ref={target(`${v.id}|bar`)}>
          <div className={s.tabs} role="tablist">
            {v.tabs.map(app => (
              <div key={app} className={`${s.tab}${app === on ? ` ${s.tabOn}` : ''}`} onPointerDown={e => tabDown(v, app, e)}>
                <button type="button" role="tab" aria-selected={app === on} onClick={() => activate(v, app)}>{appTitle(app)}</button>
                {free && <button type="button" data-act title="Close" aria-label={`Close ${appTitle(app)}`} onClick={() => closeApp(app)}>×</button>}
              </div>
            ))}
            {drag && drag.over === `${v.id}|c` && <div className={s.ghostTab} aria-hidden="true">{appTitle(drag.app)}</div>}
          </div>
          <button type="button" className={`${s.icon}${v.locked ? ` ${s.iconOn}` : ''}`} aria-pressed={v.locked}
            title={v.locked ? 'Locked: its apps are anchored here. Unlock' : 'Lock: anchor its apps to this view'}
            aria-label={v.locked ? 'Unlock this view' : 'Lock this view'}
            onClick={() => update(sp => updateNode(sp, v.id, n => n.kind === 'view' ? { ...n, locked: !n.locked } : n))}>
            <LockIcon on={v.locked} />
          </button>
          {isNav(v) && navArrow(nav!, false)}
          {free && !v.tabs.length && sp.root.id !== v.id && (
            <button type="button" className={s.icon} title="Close this view" aria-label="Close this view" onClick={() => update(sp => removeView(sp, v.id))}>×</button>
          )}
        </div>
        <div className={s.viewBody}>
          {on ? body(on) : (
            <div className={s.empty}>
              <p>An empty view. Drag a window or a tab here, or open one:</p>
              <select aria-label="Open an app window in this view" value="" disabled={sp.locked}
                onChange={e => { const app = e.target.value; if (app) update(sp => dock(sp, app, v.id, 'c')); }}>
                <option value="">Open an app window…</option>
                {APPS.filter(a => a.id !== CONTROL_MODAL && !isLocked(sp, a.id)).map(a => <option key={a.id} value={a.id}>{a.title}</option>)}
              </select>
            </div>
          )}
        </div>
        {drag && !sp.locked && drag.app !== CONTROL_MODAL && !isNav(v) && zones(v)}
        {preview(drag?.over, v.id)}
      </section>
    );
  };
  const hiddenNav = (n: Split, c: Node) => !!nav && !!sp.navHidden && n === sp.root && c.kind === 'view' && isNav(c);
  const renderNode = (n: Node): React.ReactNode => n.kind === 'view' ? renderView(n) : (() => {
    // a hidden nav gives its share to the others: their sizes are scaled up to fill the split
    const rest = n.children.reduce((t, c, i) => t + (hiddenNav(n, c) ? 0 : n.sizes[i]), 0) || 1;
    return (
    <div className={`${s.split} ${n.dir === 'row' ? s.splitRow : s.splitCol}`}>
      {n.children.map((c, i) => (
        <Fragment key={c.id}>
          {i > 0 && (
            <div className={`${s.gap}${sp.locked ? ` ${s.gapLocked}` : ''}`} role="separator"
              aria-orientation={n.dir === 'row' ? 'vertical' : 'horizontal'} onPointerDown={e => gapDown(n, i - 1, e)} />
          )}
          {hiddenNav(n, c) ? (
            <div className={`${s.cell} ${s.navStrip} ${n.dir === 'row' ? s.navStripCol : s.navStripRow}`} aria-label="Control panel (hidden)">
              {navArrow(nav!, true)}
            </div>
          ) : <div className={s.cell} style={{ flex: `${n.sizes[i] / rest} 1 0` }}>{renderNode(c)}</div>}
        </Fragment>
      ))}
    </div>
    );
  })();

  return (
    <div className={s.frame}>
      <HubSetup />
      {/* ── top bar ── */}
      <header className={s.top}>
        <div className={s.wsMenu}>
          <button type="button" className={s.wsBtn} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(m => !m)}>
            <span className={s.label}>Workspace</span><strong>{prefs.current}</strong><span aria-hidden="true">▾</span>
          </button>
          {menu && (
            <div className={s.pop} role="menu">
              <div className={s.popHead}>Open a workspace · ✓ opens when you sign in</div>
              {names.map(n => (
                <div key={n} className={`${s.popRow}${n === prefs.current ? ` ${s.popRowOn}` : ''}`}>
                  {n === HOME ? <span className={s.minusSpace} aria-hidden="true" /> : (
                    <button type="button" className={s.minus} title={`Delete ${n}`} aria-label={`Delete the workspace ${n}`}
                      onClick={() => remove(n)}>−</button>
                  )}
                  <button type="button" role="menuitemradio" aria-checked={n === prefs.current} onClick={() => switchTo(n)}>
                    {n}{n === HOME && <small> (Arcium)</small>}
                  </button>
                  <input type="checkbox" checked={prefs.default === n} aria-label={`Open ${n} when signing in`}
                    title="Open this workspace when signing in" onChange={() => setPrefs(p => ({ ...p, default: n }))} />
                </div>
              ))}
              <div className={s.popSep} />
              <button type="button" role="menuitem" onClick={newBlank}>New blank workspace…</button>
              <button type="button" role="menuitem" onClick={saveAs}>Save this layout as…</button>
              <button type="button" role="menuitem" onClick={saveLayout}>Save layout</button>
              {prefs.saved[prefs.current] && <button type="button" role="menuitem" onClick={revert}>Revert to saved layout</button>}
              {prefs.current === HOME && <button type="button" role="menuitem" onClick={resetHome}>Reset Home to Arcium’s layout</button>}
            </div>
          )}
        </div>
        <button type="button" className={s.controlBtn} title="Control panel" aria-label="Control panel"
          aria-pressed={sp.floating.some(f => isControl(f.app)) || !!viewOf(sp, CONTROL)} onClick={toggleControl}><ControlIcon /></button>
        <span className={s.grow} />
        <div className={s.whoMenu}>
          <button type="button" className={s.whoBtn} aria-haspopup="menu" aria-expanded={whoMenu}
            onClick={() => { setWhoMenu(v => !v); setMenu(false); }}>
            <span className={s.avatar} aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
            <strong>{name}</strong>
            <span aria-hidden="true" className={s.caret}>▾</span>
          </button>
          {whoMenu && (
            <div className={`${s.pop} ${s.popRight}`} role="menu" onMouseLeave={() => setWhoMenu(false)}>
              <button type="button" role="menuitem" onClick={() => { setWhoMenu(false); openApp('account'); }}>Your account</button>
              <a role="menuitem" className={s.popLink} href="/account/brokers">Brokerage accounts</a>
              <div className={s.popSep} />
              <SignOut className={s.popItem} />
            </div>
          )}
        </div>
      </header>

      {/* ── the workspace: the grid, then the floating windows ── */}
      <div className={s.stage} ref={stage} onPointerDown={() => setMenu(false)}>
        <div className={s.grid}>{renderNode(sp.root)}</div>

        {drag && !sp.locked && drag.app === CONTROL && SIDES.map(z => (   /* only the control panel docks as a nav */
          <div key={z} ref={target(`root|${z}`)} aria-hidden="true" data-edge={z}
            className={`${s.edge} ${s[`edge_${z}`]}${drag.over === `root|${z}` ? ` ${s.edgeOn}` : ''}`}>
            {drag.over === `root|${z}` && EDGE[z]}</div>
        ))}
        {preview(drag?.over, 'root')}

        {sp.floating.map((f, i) => (
          <div key={f.app} role="dialog" aria-label={appTitle(f.app)}
            className={`${s.float}${drag?.app === f.app ? ` ${s.dragging}` : ''}`}
            style={{ left: f.x, top: f.y, width: f.w, height: f.h, zIndex: isControl(f.app) ? 100 + i : 20 + i }}
            onPointerUp={e => resized(f.app, e.currentTarget)}>
            <div className={s.floatHead} onPointerDown={e => titleDown(f.app, e)}>
              <strong>{appTitle(f.app)}</strong>
              <span className={s.grow} />
              <button type="button" className={s.x} aria-label={`Close ${appTitle(f.app)}`} onClick={() => closeApp(f.app)}>×</button>
            </div>
            <div className={s.floatBody}>{body(f.app)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
