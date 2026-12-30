'use client';

// /hq: every app window the workspace manager can load, in one list. An app window hovers over the workspace as a
// floating window, or snaps into a view of the workspace grid (./Workspace.tsx); one copy of each is open at a time.
// To add one: an entry in APPS with an id, a title, a line for the control panel and what it shows.
// The control panel itself ('control') is drawn by the workspace, since it drives it.

import s from './hq.module.css';
import UsMacro from './UsMacro';
import Account from './Account';
import EngineHangar from './EngineHangar';
import SiloPanel from './SiloPanel';
import DataHubWindow from './DataHubWindow';
import StraddleWindow from './StraddleWindow';
import EarningsWindow from './EarningsWindow';
import DiscordHubPanel from './DiscordHubPanel';
import FundsView from '../funds/FundsView';
import '@/ui/hq-kit.css';

export interface AppDef {
  id: string; title: string; summary: string; Body?: () => React.ReactNode;
  size?: { w: number; h: number };   // a floating window's first size (default 380 x 300)
}

// The Discord Hub: the hub running inside the Arcium controller on the server, reached through /api/admin/discordhub
// (owner only; anyone else sees the API's error). The Data Hub's status is a section of the Data Hub window.
function DiscordHub() {
  return <div className="hq-kit" style={{ padding: 14 }}><DiscordHubPanel /></div>;
}
// Engine Funds: the funds' performance, as the public Funds page shows it (/funds, /api/funds).
function EngineFunds() {
  return <div style={{ padding: 14 }}><FundsView /></div>;
}

// The Trade Desk: placing and managing trades across the brokers. Not built yet.
function TradeDesk() {
  return (
    <div className={s.prose}>
      <h1>Trade Desk</h1>
      <p>Place and manage trades across your brokers.</p>
      <p className={s.muted}>Being built for this workspace.</p>
    </div>
  );
}

const SERVICES: AppDef[] = [
  { id: 'datahub', title: 'Data Hub', summary: 'Recording lists and recorded streams.', Body: DataHubWindow, size: { w: 1100, h: 720 } },
  { id: 'discordhub', title: 'Discord Hub', summary: 'The Arcium Discord: the bot, channels, posting and broadcasts.', Body: DiscordHub,
    size: { w: 900, h: 720 } },
  { id: 'us-macro', title: 'Macro', summary: 'US and global macro: charts, factors and the crisis flags of every nation.', Body: UsMacro,
    size: { w: 1120, h: 680 } },
  { id: 'engine-funds', title: 'Engine Funds', summary: 'The Arcium Engine Funds: live and simulated performance, as the public Funds page shows it.',
    Body: EngineFunds, size: { w: 900, h: 720 } },
  { id: 'engine-hangar', title: 'Engine Hangar', summary: 'Engines: live or simulated, their NAV, and the portfolio and models each trades.',
    Body: EngineHangar, size: { w: 1100, h: 760 } },
  { id: 'silo', title: 'Optimization Silo', summary: "A silo's time-interval stacks, settings and mixer, over its catalog.",
    Body: SiloPanel, size: { w: 1100, h: 760 } },
  { id: 'straddles', title: 'GEX Terminal', summary: 'The straddle picks at 9:45 and 15:00 New York, each with its numbers and a chart (owner).',
    Body: StraddleWindow, size: { w: 1100, h: 760 } },
  { id: 'earnings', title: 'Earnings Terminal', summary: 'Strangles ahead of earnings from the daily scan: legs, cost and edge (owner).',
    Body: EarningsWindow, size: { w: 1200, h: 760 } },
  { id: 'tradedesk', title: 'Trade Desk', summary: 'Place and manage trades across your brokers.', Body: TradeDesk },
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
  ...SERVICES,
];

export const isApp = (id: unknown): id is string => typeof id === 'string' && APPS.some(a => a.id === id);
export const appTitle = (id: string) => APPS.find(a => a.id === id)?.title ?? id;
export const appSize = (id: string) => APPS.find(a => a.id === id)?.size ?? { w: 380, h: 300 };
