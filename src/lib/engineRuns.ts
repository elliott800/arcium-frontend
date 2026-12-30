// Engine run requests: Off / Simulated / Live picked on a backend engine's page in the Engine Hangar (admins only).
// The engine's machine, signed with its own key, reads them (/api/machine/engine-runs) and applies each new request
// once with the engine's own controller; the machine's next report shows the run it keeps. Live runs on the OANDA
// practice account only: the engine runner refuses anything else.

import { getDb } from '@/lib/db';

export const RUNS = ['off', 'simulated', 'live'] as const;
export type Run = typeof RUNS[number];
export interface RunRequest { machine_name: string; engine: string; run: Run; requested_by: string; requested_at: string }

let ready: Promise<void> | null = null;
function ensure(): Promise<void> {
  ready ??= getDb().prepare(`CREATE TABLE IF NOT EXISTS engine_run_requests (
      machine_name text NOT NULL,
      engine text NOT NULL,
      run text NOT NULL,
      requested_by text NOT NULL,
      requested_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (machine_name, engine))`).run().then(() => undefined).catch(e => { ready = null; throw e; });
  return ready;
}

const iso = (r: Record<string, unknown>): RunRequest => ({ machine_name: String(r.machine_name), engine: String(r.engine), run: r.run as Run,
  requested_by: String(r.requested_by), requested_at: new Date(String(r.requested_at)).toISOString() });

export async function listRuns(): Promise<RunRequest[]> {
  await ensure();
  return (await getDb().prepare('SELECT * FROM engine_run_requests ORDER BY machine_name, engine').all() as Record<string, unknown>[]).map(iso);
}

export async function requestRun(machine: string, engine: string, run: string, by: string): Promise<void> {
  await ensure();
  machine = machine.trim().slice(0, 80); engine = engine.trim().slice(0, 120);
  if (!machine || !/^[a-z][a-z0-9_]{1,60}$/.test(engine) || !(RUNS as readonly string[]).includes(run)) throw new Error('bad request');
  await getDb().prepare(`INSERT INTO engine_run_requests (machine_name, engine, run, requested_by) VALUES (?, ?, ?, ?)
      ON CONFLICT (machine_name, engine) DO UPDATE SET run = EXCLUDED.run, requested_by = EXCLUDED.requested_by, requested_at = now()`)
    .run(machine, engine, run, by);
}

/** For a machine (signed with its own key): the run requested for each of its engines. */
export async function runsForMachine(machine: string): Promise<Record<string, { run: Run; requested_at: string }>> {
  await ensure();
  const rows = await getDb().prepare('SELECT * FROM engine_run_requests WHERE machine_name = ?').all(machine) as Record<string, unknown>[];
  return Object.fromEntries(rows.map(iso).map(r => [r.engine, { run: r.run, requested_at: r.requested_at }]));
}
