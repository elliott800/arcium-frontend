// The workspace a person arranges: where the nav bar is docked, which dashboards the menu lists (set from
// the checklist), which are open as tabs, and named workspaces to switch between. Stored in the user's
// preferences (user_preferences, key `workspace`) so it follows them to any browser.
//
// Home is Arcium's own workspace (HOME_TABS, reset each time it is entered); every other name is one the person
// saved. `default` is the one signing in opens (checked in the workspace menu): Home until they pick another.
export type Dock = 'left' | 'right' | 'top' | 'bottom';

export interface Layout {
  dock: Dock;
  menu: string[] | null;          // dashboards listed in the menu; null = every one this person may open
  tabs: string[];                 // open dashboards, in tab order
}

export interface WorkspacePrefs extends Layout {
  panel: boolean;                 // the side panel is shown
  current: string;                // the named workspace in use (HOME or a saved one)
  default: string;                // the workspace signing in opens (HOME or a saved one)
  saved: Record<string, Layout>;  // the person's own workspaces
}

/** Arcium's workspace, and the dashboards it opens with (those this person may not open are dropped). */
export const HOME = 'Home';
export const HOME_TABS = ['factory.silos', 'factory.engines', 'datahub.portfolios'];

export const DEFAULT_PREFS: WorkspacePrefs = {
  dock: 'left', panel: true, menu: null, tabs: [], current: HOME, default: HOME, saved: {},
};

const DOCKS: Dock[] = ['left', 'right', 'top', 'bottom'];
const ids = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 100) : [];

/** Whatever is stored, a valid WorkspacePrefs (unknown dashboards are dropped by the shell). */
export function readPrefs(v: unknown): WorkspacePrefs {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const layout = (x: unknown): Layout => {
    const l = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    return {
      dock: DOCKS.includes(l.dock as Dock) ? l.dock as Dock : 'left',
      menu: l.menu === null || l.menu === undefined ? null : ids(l.menu),
      tabs: ids(l.tabs),
    };
  };
  const saved: Record<string, Layout> = {};
  if (o.saved && typeof o.saved === 'object') {
    for (const [k, x] of Object.entries(o.saved as Record<string, unknown>).slice(0, 30)) saved[k.slice(0, 40)] = layout(x);
  }
  delete saved[HOME];
  const known = (v: unknown) => typeof v === 'string' && v.slice(0, 40) in saved ? v.slice(0, 40) : HOME;  // 'Main', the old unsaved name, is Home now
  return { ...layout(o), panel: o.panel !== false, current: known(o.current), default: known(o.default), saved };
}
