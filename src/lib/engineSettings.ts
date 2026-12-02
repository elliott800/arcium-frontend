// Engine settings: everything that defines how one engine trades, besides its portfolio and model layout.
// They live with the engine on the site (engine_configs / engine_hangar), never in a settings file on the laptop:
// the laptop's engine file is generated with them as its arguments, and is regenerated only while it is stopped.
// Shared by the server (validation) and the portal (editing), so no server-only imports here.

export type RotatorKind = 'fixed';                 // rotators are not built yet: 'fixed' keeps the layout as set
export type RiskMethod = 'drawdown' | 'sharpe';
export type TransactionModel = 'market' | 'mid' | 'passive' | 'aggressive';
export type AllocationMode = 'full' | 'percent' | 'units';

export interface Allocation { mode: AllocationMode; value: number }
export interface EngineAccount {
  account_id: string;            // accounts.id, or 'sim' for the simulated account
  name: string;                  // shown in the portal
  allocation: Allocation;
}
export interface EngineSettings {
  portfolio_rotator: { kind: RotatorKind };
  model_rotator: { kind: RotatorKind };
  risk: { method: RiskMethod; dd_limit: number; theta: number; hurdle: number };
  transaction: { model: TransactionModel; offset: number };   // offset: price fraction of the spread for limit orders
  accounts: EngineAccount[];
  sim_balance: number;           // the simulated account's starting balance (sim engines)
}

export const RISK_METHODS: { id: RiskMethod; label: string; help: string }[] = [
  { id: 'drawdown', label: 'Drawdown target', help: 'Size each instrument so its worst drawdown fits the drawdown limit.' },
  { id: 'sharpe', label: 'Sharpe scaled (max risk)', help: 'Size by Sharpe² × theta: more to what has performed best.' },
];
export const TRANSACTION_MODELS: { id: TransactionModel; label: string; help: string }[] = [
  { id: 'market', label: 'Market', help: 'Market orders: always filled, pays the spread.' },
  { id: 'mid', label: 'Mid price', help: 'Limit orders at the mid price.' },
  { id: 'passive', label: 'Passive limit', help: 'Limit orders on your side of the spread (give), offset into it.' },
  { id: 'aggressive', label: 'Aggressive limit', help: 'Limit orders across the spread (take), offset past the touch.' },
];
export const ROTATORS: { id: RotatorKind; label: string }[] = [{ id: 'fixed', label: 'Fixed (no rotation)' }];

export const SIM_ACCOUNT: EngineAccount = { account_id: 'sim', name: 'Simulated account', allocation: { mode: 'full', value: 100 } };

export function defaultSettings(kind: 'sim' | 'live'): EngineSettings {
  return {
    portfolio_rotator: { kind: 'fixed' }, model_rotator: { kind: 'fixed' },
    risk: { method: 'drawdown', dd_limit: 0.5, theta: 0.5, hurdle: 1 },
    transaction: { model: 'market', offset: 0.51 },
    accounts: kind === 'sim' ? [{ ...SIM_ACCOUNT, allocation: { ...SIM_ACCOUNT.allocation } }] : [],
    sim_balance: 10000,
  };
}

const num = (v: unknown, d: number) => { const n = Number(v); return Number.isFinite(n) ? n : d; };

export function cleanAllocation(a: unknown): Allocation {
  const o = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>;
  const mode: AllocationMode = o.mode === 'percent' || o.mode === 'units' ? o.mode : 'full';
  if (mode === 'percent') return { mode, value: Math.min(100, Math.max(1, num(o.value, 100))) };
  if (mode === 'units') return { mode, value: Math.max(0, num(o.value, 0)) };
  return { mode, value: 100 };
}

/** A valid settings object for an engine of this kind; unknown or out-of-range values fall back to defaults. */
export function cleanSettings(raw: unknown, kind: 'sim' | 'live'): EngineSettings {
  const d = defaultSettings(kind);
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const risk = o.risk ?? {};
  const tx = o.transaction ?? {};
  const seen = new Set<string>();
  const accounts: EngineAccount[] = (Array.isArray(o.accounts) ? o.accounts : d.accounts)
    .map((x: any) => ({ account_id: String(x?.account_id ?? '').slice(0, 64), name: String(x?.name ?? '').slice(0, 80), allocation: cleanAllocation(x?.allocation) }))
    .filter((x: EngineAccount) => x.account_id && !seen.has(x.account_id) && seen.add(x.account_id))
    // a sim engine trades only the simulated account; a live engine only real (practice) accounts
    .filter((x: EngineAccount) => (kind === 'sim') === (x.account_id === 'sim'))
    .slice(0, 20);
  return {
    portfolio_rotator: { kind: 'fixed' },
    model_rotator: { kind: 'fixed' },
    risk: {
      method: risk.method === 'sharpe' ? 'sharpe' : 'drawdown',
      dd_limit: Math.min(1, Math.max(0.01, num(risk.dd_limit, d.risk.dd_limit))),
      theta: Math.min(10, Math.max(0, num(risk.theta, d.risk.theta))),
      hurdle: Math.max(0, num(risk.hurdle, d.risk.hurdle)),
    },
    transaction: {
      model: (['market', 'mid', 'passive', 'aggressive'] as const).includes(tx.model) ? tx.model : 'market',
      offset: Math.min(1, Math.max(0, num(tx.offset, d.transaction.offset))),
    },
    accounts: kind === 'sim' && accounts.length === 0 ? d.accounts : accounts,
    sim_balance: Math.max(1, num(o.sim_balance, d.sim_balance)),
  };
}

export function allocate(balance: number, a: Allocation): number {
  if (a.mode === 'percent') return balance * a.value / 100;
  if (a.mode === 'units') return balance > 0 ? Math.min(a.value, balance) : 0;
  return balance;
}
