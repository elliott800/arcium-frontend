'use client';

// /hq: every app window the workspace manager can load, in one list. An app window hovers over the workspace as a
// floating window, or snaps into a view of the workspace grid (./Workspace.tsx); one copy of each is open at a time.
// To add one: an entry in APPS with an id, a title, a line for the control panel and what it shows.
// The control panel itself ('control') is drawn by the workspace, since it drives it.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import s from './hq.module.css';

export interface AppDef { id: string; title: string; summary: string; Body?: () => React.ReactNode }

// ── Home: Arcium's own content ──
function Home() {
  return (
    <div className={s.prose}>
      <h1>Welcome to Arcium</h1>
      <p>This is your Home workspace. Everything here is an <strong>app window</strong>: it can hover over the workspace
        or snap into the grid.</p>
      <ul>
        <li><strong>Open apps</strong> from the control panel (the four squares in the top bar).</li>
        <li><strong>Snap</strong>: drag a window by its title, or a tab, and drop it on a target. The centre adds it as a
          tab; N / S / E / W splits that view; the targets at the workspace edges add a whole row or column.</li>
        <li><strong>Resize</strong> views by dragging the gaps between them; floating windows by their corner.</li>
        <li><strong>Lock</strong> a view (its padlock) to anchor its apps there, or lock the whole layout from the control panel.</li>
        <li><strong>Workspaces</strong> (top right): save this arrangement under a name and tick the one to open when you sign in.</li>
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

export const CONTROL = 'control';
export const APPS: AppDef[] = [
  { id: CONTROL, title: 'Control panel', summary: 'Open app windows, choose a layout, lock the layout.' },
  { id: 'home', title: 'Home', summary: 'Arcium’s welcome and how the workspace works.', Body: Home },
  { id: 'notes', title: 'Notes', summary: 'A scratch pad kept in this browser.', Body: Notes },
  { id: 'clock', title: 'Clock', summary: 'The local time.', Body: Clock },
];

export const isApp = (id: unknown): id is string => typeof id === 'string' && APPS.some(a => a.id === id);
export const appTitle = (id: string) => APPS.find(a => a.id === id)?.title ?? id;
