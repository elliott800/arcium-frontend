'use client';

// The Arcium controller picker of the Silo and Engine Hangar panels: a drop-down of the controller machines the
// account may use (the owner every one, another account those granted in Control > Machines > Access, as
// /api/machines/status lists them). The panel then shows only that controller's silos or engines. The choice is
// kept in this browser, shared by both panels.
import { useState } from 'react';

const KEY = 'arcium.controller';

/** The picked controller: the remembered one while it is still in the list, else the first. */
export function useController(names: string[]): [string, (name: string) => void] {
  const [pick, setPick] = useState(() => {
    try { return typeof window === 'undefined' ? '' : window.localStorage.getItem(KEY) ?? ''; } catch { return ''; }   // storage off: the first
  });
  const choose = (name: string) => {
    setPick(name);
    try { window.localStorage.setItem(KEY, name); } catch { /* storage off: this page only */ }
  };
  return [names.includes(pick) ? pick : (names[0] ?? ''), choose];
}

export default function ControllerPicker({ names, value, onChange }: {
  names: string[]; value: string; onChange: (name: string) => void;
}) {
  if (!names.length) return null;
  return (
    <select className="m-input" aria-label="Arcium controller" title="Arcium controller" value={value}
      onChange={e => onChange(e.target.value)} disabled={names.length < 2}>
      {names.map(n => <option key={n} value={n}>{n}</option>)}
    </select>
  );
}
