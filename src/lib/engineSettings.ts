// Engine settings: everything that defines how one engine trades, besides its portfolio and model layout.
// They live with the engine on the site (engine_configs / engine_hangar), never in a settings file on the laptop:
// the laptop's engine file is generated with them as its arguments, and is regenerated only while it is stopped.
// Shared by the server (validation) and the portal (editing), so no server-only imports here.

export type RotatorKind = 'fixed';                 // rotators are not built yet: 'fixed' keeps the layout as set
export type RiskMethod = 'drawdown' | 'sharpe' | 'var' | 'vol_target';
export type TransactionModel = 'market' | 'mid' | 'passive' | 'aggressive';
export type AllocationMode = 'full' | 'percent' | 'units';

export interface Allocation { mode: AllocationMode; value: number }
export interface EngineAccount {
  account_id: string;            // accounts.id, or 'sim' for the simulated account
  name: string;                  // shown in the portal
  allocation: Allocation;
}
/** The bar rates an engine can trade at. An engine has one, set in its settings, and every instrument and model on it
 *  uses that rate. */
export const DATA_RATES = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D', 'W'] as const;
export type DataRate = (typeof DATA_RATES)[number];

export type HurdleSwitch = 'units' | 'dollars' | 'percentage';
export const HURDLE_SWITCHES: { id: HurdleSwitch; label: string; help: string }[] = [
  { id: 'units', label: 'Units', help: 'Trade when the change is more than the hurdle in units.' },
  { id: 'dollars', label: 'Dollars', help: 'Trade when the change is worth more than the hurdle in the account currency.' },
  { id: 'percentage', label: 'Percent of position', help: 'Trade when the change is more than the hurdle as a percent of the current position (opening from flat always trades).' },
];

export interface EngineSettings {
  data_rate: DataRate;           // the engine's one bar rate: the same for every instrument on it
  portfolio_rotator: { kind: RotatorKind };
  model_rotator: { kind: RotatorKind };
  risk: {
    method: RiskMethod; dd_limit: number; theta: number; hurdle: number;
    // the smallest move worth an order: in units, dollars (account currency) or percent of the position
    hurdle_switch: HurdleSwitch;
    // the risk table gives each instrument's equity available under every method; `method` picks riskable equity
    // vol_target: size to target_vol, levered to strategy_vol; var: 1-day VaR (var_conf, var_window) = its share of
    // var_budget x NAV; every method within max_gross x NAV gross and max_margin x NAV margin
    target_vol: number; strategy_vol: number; vol_window: number;
    var_conf: number; var_budget: number; var_window: number;
    max_gross: number; max_margin: number;
  };
  transaction: { model: TransactionModel; offset: number };   // offset: price fraction of the spread for limit orders
  accounts: EngineAccount[];
  sim_balance: number;           // the simulated account's starting balance (sim engines)
}

export const RISK_METHODS: { id: RiskMethod; label: string; help: string }[] = [
  { id: 'drawdown', label: 'Drawdown target', help: 'Size each instrument so its worst drawdown fits the drawdown limit.' },
  { id: 'sharpe', label: 'Sharpe scaled (max risk)', help: 'Size by Sharpe² × theta: more to what has performed best.' },
  { id: 'var', label: 'VaR budget', help: 'Size each instrument so its 1-day historical VaR is its share of a VaR budget of the account.' },
  { id: 'vol_target', label: 'Volatility target', help: 'Size each instrument to a target volatility, levered to a target strategy volatility, within a gross-exposure and margin cap.' },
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
    data_rate: 'D',
    portfolio_rotator: { kind: 'fixed' }, model_rotator: { kind: 'fixed' },
    risk: { method: 'drawdown', dd_limit: 0.5, theta: 0.5, hurdle: 1, hurdle_switch: 'units',
            target_vol: 0.15, strategy_vol: 0.15, vol_window: 20,   // neutral placeholders: each engine keeps its own values on its machine
            var_conf: 0.99, var_budget: 0.05, var_window: 250, max_gross: 15, max_margin: 0.80 },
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
    data_rate: (DATA_RATES as readonly string[]).includes(String(o.data_rate)) ? o.data_rate as DataRate : d.data_rate,
    portfolio_rotator: { kind: 'fixed' },
    model_rotator: { kind: 'fixed' },
    risk: {
      method: (['sharpe', 'var', 'vol_target'] as const).includes(risk.method) ? risk.method : 'drawdown',
      dd_limit: Math.min(1, Math.max(0.01, num(risk.dd_limit, d.risk.dd_limit))),
      theta: Math.min(10, Math.max(0, num(risk.theta, d.risk.theta))),
      hurdle: Math.max(0, num(risk.hurdle, d.risk.hurdle)),
      hurdle_switch: (['dollars', 'percentage'] as const).includes(risk.hurdle_switch as 'dollars' | 'percentage')
        ? risk.hurdle_switch : 'units',
      target_vol: Math.min(1, Math.max(0.01, num(risk.target_vol, d.risk.target_vol))),
      strategy_vol: Math.min(2, Math.max(0.01, num(risk.strategy_vol, d.risk.strategy_vol))),
      vol_window: Math.round(Math.min(500, Math.max(10, num(risk.vol_window, d.risk.vol_window)))),
      var_conf: Math.min(0.999, Math.max(0.8, num(risk.var_conf, d.risk.var_conf))),
      var_budget: Math.min(1, Math.max(0.001, num(risk.var_budget, d.risk.var_budget))),
      var_window: Math.round(Math.min(2000, Math.max(30, num(risk.var_window, d.risk.var_window)))),
      max_gross: Math.min(50, Math.max(0.1, num(risk.max_gross, d.risk.max_gross))),
      max_margin: Math.min(1, Math.max(0.05, num(risk.max_margin, d.risk.max_margin))),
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
