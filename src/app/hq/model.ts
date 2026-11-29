// /hq: the workspace manager's model (pure functions, no React). A workspace is a grid, a tree of splits whose leaves
// are views, each holding app windows as tabs, plus the app windows floating over it. Saved to the user's
// preferences (key `hq`) as Prefs: every workspace by name, the one in use, and the one signing in opens. A workspace's
// arrangement is kept as it changes; `saved` holds the layout its Save layout button last saved, to revert to.

import { CONTROL, appSize, isApp, isControl } from './apps';

// ── types ──
export type Side = 'n' | 's' | 'e' | 'w';
export type Zone = Side | 'c';                          // c: into the view as a tab; a side: split the view there
export interface View { kind: 'view'; id: string; tabs: string[]; active: string | null; locked: boolean }
export interface Split { kind: 'split'; id: string; dir: 'row' | 'col'; sizes: number[]; children: Node[] }
export type Node = View | Split;
export interface Floating { app: string; x: number; y: number; w: number; h: number }
// navHidden: the control panel, docked as a nav (alone in a panel at an edge of the workspace), is hidden to a strip
export interface Space { root: Node; floating: Floating[]; locked: boolean; navHidden?: boolean }
export interface Prefs { v: 2; home: number; current: string; default: string; spaces: Record<string, Space>; saved: Record<string, Space> }

export const HOME = 'Home';
const uid = () => Math.random().toString(36).slice(2, 10);

// ── building ──
export const view = (tabs: string[] = [], locked = false): View => ({ kind: 'view', id: uid(), tabs, active: tabs[0] ?? null, locked });
export const split = (dir: 'row' | 'col', children: Node[], sizes?: number[]): Split =>
  ({ kind: 'split', id: uid(), dir, children, sizes: sizes ?? children.map(() => 1 / children.length) });

/** The Home workspace, Arcium's preset and the default one: the welcome on the left, the Data Hub and the Discord Hub
 *  stacked on the right. HOME_VERSION goes up when it changes, so a saved Home from before is replaced by it. */
export const HOME_VERSION = 2;
export const homeSpace = (): Space => ({
  root: split('row', [view(['welcome']), split('col', [view(['datahub']), view(['discordhub'])])], [0.6, 0.4]),
  floating: [], locked: false,
});
export const blankSpace = (): Space => ({ root: view(), floating: [], locked: false });

export const PRESETS: { id: string; label: string; build: () => Node }[] = [
  { id: 'single', label: 'Single', build: () => view() },
  { id: 'cols2', label: '2 columns', build: () => split('row', [view(), view()]) },
  { id: 'cols3', label: '3 columns', build: () => split('row', [view(), view(), view()]) },
  { id: 'rows2', label: '2 rows', build: () => split('col', [view(), view()]) },
  { id: 'grid4', label: '2 × 2 grid', build: () => split('col', [split('row', [view(), view()]), split('row', [view(), view()])]) },
  { id: 'side', label: 'Main + side', build: () => split('row', [view(), split('col', [view(), view()])], [0.66, 0.34]) },
  { id: 'bottom', label: 'Main + bottom', build: () => split('col', [view(), split('row', [view(), view()])], [0.66, 0.34]) },
];

// ── reading the tree ──
export const views = (n: Node): View[] => n.kind === 'view' ? [n] : n.children.flatMap(views);
export const viewOf = (sp: Space, app: string) => views(sp.root).find(v => v.tabs.includes(app));
export const isLocked = (sp: Space, app: string) => !!viewOf(sp, app)?.locked;

function mapNode(n: Node, id: string, f: (n: Node) => Node): Node {
  if (n.id === id) return f(n);
  return n.kind === 'split' ? { ...n, children: n.children.map(c => mapNode(c, id, f)) } : n;
}
const tidy = (n: Node): Node => {
  if (n.kind === 'view') return n;
  const children = n.children.map(tidy);
  return children.length === 1 ? children[0] : { ...n, children };
};
const sideDir = (z: Side) => z === 'n' || z === 's' ? 'col' : 'row';
const sideFirst = (z: Side) => z === 'n' || z === 'w';

// ── changing it (each returns a new Space) ──
export const updateNode = (sp: Space, id: string, f: (n: Node) => Node): Space => ({ ...sp, root: mapNode(sp.root, id, f) });

/** Take an app window out of wherever it is (a view's tabs or the floating windows); its view stays, maybe empty. */
/** Takes an app window out of wherever it is. A panel it leaves empty goes too (unless it is `keep`, the panel it is
 *  being docked into, or the only one), so dragging a window away never leaves a blank strip behind. */
export function takeOut(sp: Space, app: string, keep?: string): Space {
  const emptied = views(sp.root).find(v => v.tabs.length === 1 && v.tabs[0] === app);
  const strip = (n: Node): Node => {
    if (n.kind === 'split') return { ...n, children: n.children.map(strip) };
    if (!n.tabs.includes(app)) return n;
    const tabs = n.tabs.filter(t => t !== app);
    return { ...n, tabs, active: n.active === app ? tabs[tabs.length - 1] ?? null : n.active };
  };
  const out = { ...sp, root: strip(sp.root), floating: sp.floating.filter(f => f.app !== app) };
  return emptied && emptied.id !== keep ? removeView(out, emptied.id) : out;
}

export function float(sp: Space, app: string, at: { x: number; y: number; w?: number; h?: number }): Space {
  const o = takeOut(sp, app);
  const want = isControl(app) ? { w: 500, h: 460 } : appSize(app);
  // never wider or taller than the screen leaves room for
  const room = typeof window === 'undefined' ? want : { w: window.innerWidth - at.x - 24, h: window.innerHeight - at.y - 80 };
  const size = { w: Math.max(220, Math.min(want.w, room.w)), h: Math.max(140, Math.min(want.h, room.h)) };
  return { ...o, floating: [...o.floating, { app, x: at.x, y: at.y, w: at.w ?? size.w, h: at.h ?? size.h }] };
}

/** Snap an app window into a view ('root': the whole workspace's edge): the centre adds it as a tab, a side splits. */
export function dock(sp: Space, app: string, target: string, zone: Zone): Space {
  const o = takeOut(sp, app, target);
  if (target === 'root') {
    if (zone === 'c') return o;
    const nv = view([app]);
    const first = sideFirst(zone);
    // the control panel docks as a slim strip (a row of tabs along the top or bottom, a column down a side)
    const part = app === CONTROL ? (sideDir(zone) === 'col' ? 0.2 : 0.24) : 0.3;
    return { ...o, root: split(sideDir(zone), first ? [nv, o.root] : [o.root, nv], first ? [part, 1 - part] : [1 - part, part]) };
  }
  return updateNode(o, target, n => {
    if (n.kind !== 'view') return n;
    if (zone === 'c') return { ...n, tabs: [...n.tabs, app], active: app };
    const nv = view([app]);
    return split(sideDir(zone), sideFirst(zone) ? [nv, n] : [n, nv]);
  });
}

/** Close an empty cell of the grid; its neighbours share its room. The last cell always stays. */
export function removeView(sp: Space, id: string): Space {
  const rec = (n: Node): Node => {
    if (n.kind === 'view') return n;
    const i = n.children.findIndex(c => c.id === id);
    if (i < 0) return { ...n, children: n.children.map(rec) };
    const sizes = n.sizes.filter((_, j) => j !== i), total = sizes.reduce((a, b) => a + b, 0) || 1;
    return { ...n, children: n.children.filter((_, j) => j !== i), sizes: sizes.map(x => x / total) };
  };
  return sp.root.id === id ? sp : { ...sp, root: tidy(rec(sp.root)) };
}

/** A new grid from a preset: the open views' apps (and their locks) fill its cells in order; extra ones share the last. */
export function applyPreset(sp: Space, build: () => Node): Space {
  const open = views(sp.root).filter(v => v.tabs.length);
  let root = build();
  const cells = views(root);
  open.forEach((v, i) => {
    const cell = cells[Math.min(i, cells.length - 1)];
    root = mapNode(root, cell.id, n => n.kind === 'view'
      ? { ...n, tabs: [...n.tabs, ...v.tabs], active: n.active ?? v.active, locked: n.locked || v.locked } : n);
  });
  return { ...sp, root };
}

// ── reading what is stored (anything unknown is dropped; each app is open once at most) ──
const obj = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;

function readNode(x: unknown, seen: Set<string>, depth = 0): Node | null {
  const o = obj(x);
  if (depth > 10) return null;
  const id = typeof o.id === 'string' && o.id ? o.id.slice(0, 40) : uid();
  if (o.kind === 'split') {
    const kids = (Array.isArray(o.children) ? o.children : []).slice(0, 8).map(c => readNode(c, seen, depth + 1)).filter((c): c is Node => !!c);
    if (kids.length < 2) return kids[0] ?? null;
    const raw = Array.isArray(o.sizes) && o.sizes.length === kids.length && o.sizes.every(n => typeof n === 'number' && n > 0)
      ? o.sizes as number[] : kids.map(() => 1);
    const total = raw.reduce((a, b) => a + b, 0);
    return { kind: 'split', id, dir: o.dir === 'col' ? 'col' : 'row', sizes: raw.map(n => n / total), children: kids };
  }
  if (o.kind !== 'view') return null;
  const tabs = (Array.isArray(o.tabs) ? o.tabs : []).filter(isApp).filter(t => !seen.has(t) && !!seen.add(t));
  return { kind: 'view', id, tabs, active: typeof o.active === 'string' && tabs.includes(o.active) ? o.active : tabs[0] ?? null, locked: o.locked === true };
}

function readSpace(x: unknown): Space | null {
  const o = obj(x), seen = new Set<string>();
  const root = readNode(o.root, seen);
  if (!root) return null;
  const num = (v: unknown, d: number) => typeof v === 'number' && isFinite(v) ? v : d;
  const floating = (Array.isArray(o.floating) ? o.floating : []).map(obj)
    .filter(f => isApp(f.app) && !seen.has(f.app as string) && !!seen.add(f.app as string))
    .map(f => ({ app: f.app as string, x: num(f.x, 60), y: num(f.y, 40), w: Math.max(220, num(f.w, 380)), h: Math.max(140, num(f.h, 300)) }));
  return { root, floating, locked: o.locked === true, navHidden: o.navHidden === true };
}

export function readPrefs(v: unknown): Prefs {
  const o = obj(v);
  const spaces: Record<string, Space> = {};
  if (o.v === 2) {
    for (const [k, x] of Object.entries(obj(o.spaces)).slice(0, 30)) { const sp = readSpace(x); if (sp) spaces[k.slice(0, 40)] = sp; }
  }
  const fresh = !spaces[HOME] || o.home !== HOME_VERSION;
  if (fresh) spaces[HOME] = homeSpace();
  const saved: Record<string, Space> = {};
  if (o.v === 2) {
    for (const [k, x] of Object.entries(obj(o.saved))) {
      if (!(k in spaces) || (k === HOME && fresh)) continue;
      const sp = readSpace(x); if (sp) saved[k] = sp;
    }
  }
  const pick = (n: unknown) => typeof n === 'string' && n in spaces ? n : HOME;
  return { v: 2, home: HOME_VERSION, current: pick(o.current), default: pick(o.default), spaces, saved };
}
