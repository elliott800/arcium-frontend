'use client';

// /hq: every app window the workspace manager can load, in one list. An app window hovers over the workspace as a
// floating window, or snaps into a view of the workspace grid (./Workspace.tsx); one copy of each is open at a time.
// To add one: an entry in APPS with an id, a title, a line for the control panel and what it shows.
// The control panel itself ('control') is drawn by the workspace, since it drives it.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import s from './hq.module.css';
import UsMacro from './UsMacro';
import Account from './Account';
import EngineHangar from './EngineHangar';
import SiloPanel from './SiloPanel';

export interface AppDef {
  id: string; title: string; summary: string; Body?: () => React.ReactNode;
  size?: { w: number; h: number };   // a floating window's first size (default 380 x 300)
}

// ── Welcome: Arcium's own content, in the Home workspace ──
function Welcome() {
  return (
    <div className={s.prose}>
      <h1>Welcome to Arcium</h1>
      <p>This is your Home workspace. Everything here is an <strong>app window</strong>: it can hover over the workspace
        or snap into the grid.</p>
      <ul>
        <li><strong>Open apps</strong> from the control panel (the four squares in the top bar): click one, or drag it in.</li>
        <li><strong>Dock</strong>: drag a window by its title, or a tab, over a panel. Drop it on the panel’s tabs or its
          middle to add it as a tab there; on a band along a side to split the panel; on the thin bands at the
          workspace’s edges for a whole row or column. Drop anywhere else and it floats.</li>
        <li><strong>Resize</strong> views by dragging the gaps between them; floating windows by their corner.</li>
        <li><strong>Lock</strong> a panel (its padlock) to anchor its apps there: they can’t be closed or dragged out, though you can still add tabs to it. Or lock the whole layout from the control panel.</li>
        <li><strong>Workspaces</strong> (top left): save this arrangement under a name and tick the one to open when you sign in.</li>
      </ul>
      <p className={s.muted}><Link href="/about">About Arcium Signals</Link></p>
    </div>
  );
}

// ── starter apps (stand-ins until the real ones are built) ──
function Notes() {
  const [text, setText] = useState('');
  // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only (localStorage)
  useEffect(() => { setText(localStorage.getItem('hq.notes') ?? ''); }, []);
  return (
    <textarea className={s.notes} value={text} placeholder="Notes, kept in this browser"
      onChange={e => { setText(e.target.value); localStorage.setItem('hq.notes', e.target.value); }} />
  );
}

function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, []);
  return <div className={s.clock}>{now ? now.toLocaleTimeString() : ''}<small>{now ? now.toDateString() : ''}</small></div>;
}

// ── the Arcium services ──
// The Data Hub and the Discord Hub are the ones being built into this frontend next; until then their windows link to
// their current pages. Every other service is a placeholder window for now.
function placeholder(title: string, what: string) {
  return function Placeholder() {
    return (
      <div className={s.prose}>
        <h1>{title}</h1>
        <p>{what}</p>
        <p className={s.muted}>Coming to the new Arcium frontend. This window is a placeholder.</p>
      </div>
    );
  };
}

function DataHub() {
  return (
    <div className={s.prose}>
      <h1>Data Hub</h1>
      <p>Recording lists, sources and every recorded stream.</p>
      <p className={s.muted}>Being rebuilt for this workspace. For now: <Link href="/datahub">open the current Data Hub</Link>.</p>
    </div>
  );
}

function DiscordHub() {
  return (
    <div className={s.prose}>
      <h1>Discord Hub</h1>
      <p>The Arcium Discord: its bots, channels and members.</p>
      <p className={s.muted}>Being rebuilt for this workspace. For now:{' '}
        <a href="https://discordhub.arciumsignals.com" target="_blank" rel="noopener">open the current Discord Hub</a>.</p>
    </div>
  );
}

const SERVICES: AppDef[] = [
  { id: 'datahub', title: 'Data Hub', summary: 'Recording lists and recorded streams.', Body: DataHub },
  { id: 'discordhub', title: 'Discord Hub', summary: 'The Arcium Discord.', Body: DiscordHub },
  { id: 'us-macro', title: 'Macro', summary: 'US and global macro: charts, factors and the crisis flags of every nation.', Body: UsMacro,
    size: { w: 1120, h: 680 } },
  { id: 'engine-hangar', title: 'Engine Hangar', summary: 'Engines: live or simulated, their NAV, and the portfolio and models each trades.',
    Body: EngineHangar, size: { w: 1100, h: 760 } },
  { id: 'silo', title: 'Silo', summary: "A silo's time-interval stacks, settings and mixer, over its catalog.",
    Body: SiloPanel, size: { w: 1100, h: 760 } },
  ...([
    ['factory', 'Factory', 'Machines, silos, engines, the optimizer, models and portfolios.'],
    ['fusion', 'Fusion Analysis', 'Macro analysis and the Fusion modules.'],
    ['portfolios', 'Portfolio Maker', 'Build and track portfolios of instruments.'],
    ['brokerhub', 'Broker Hub', 'Broker APIs.'],
    ['seedhub', 'Seed Hub', 'Seed modules for the Factory.'],
    ['serviceshub', 'Services Hub', 'Arcium services and the trader tools.'],
    ['arcade', 'Arcade', 'Games and challenges.'],
    ['sites', 'Arcium Sites', 'The client portal for Arcium Sites.'],
    ['tradedesk', 'Trade Desk', 'Place and manage trades across your brokers.'],
  ] as const).map(([id, title, what]) => ({ id, title, summary: what, Body: placeholder(title, what) })),
  { id: 'account', title: 'Account', summary: 'Your account, sign-in and passkeys.', Body: Account, size: { w: 520, h: 420 } },
];

// The control panel: at most two in a workspace, one docked as the nav (CONTROL) and one floating as a modal
// (CONTROL_MODAL, opened by the control panel button while the nav is in focus; it never docks).
export const CONTROL = 'control';
export const CONTROL_MODAL = 'control-modal';
export const isControl = (id: string) => id === CONTROL || id === CONTROL_MODAL;
export const APPS: AppDef[] = [
  { id: CONTROL, title: 'Control panel', summary: 'Open app windows, choose a layout, lock the layout.' },
  { id: CONTROL_MODAL, title: 'Control panel', summary: 'The control panel as a modal, beside the nav.' },
  { id: 'welcome', title: 'Welcome', summary: 'Arcium’s welcome and how the workspace works.', Body: Welcome },
  ...SERVICES,
  { id: 'notes', title: 'Notes', summary: 'A scratch pad kept in this browser.', Body: Notes },
  { id: 'clock', title: 'Clock', summary: 'The local time.', Body: Clock },
];

export const isApp = (id: unknown): id is string => typeof id === 'string' && APPS.some(a => a.id === id);
export const appTitle = (id: string) => APPS.find(a => a.id === id)?.title ?? id;
export const appSize = (id: string) => APPS.find(a => a.id === id)?.size ?? { w: 380, h: 300 };
