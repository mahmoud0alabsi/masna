'use client';

// Which specialist reviewers run at each risk level. The repo's policy file sets the floor, shown as
// locked; ticks here only add to it. Your own are a name and a line saying what to look for.

import { Lock, Plus, X } from 'lucide-react';
import { useState } from 'react';
import type { WorkflowView } from '@api/types.ts';
import { addSpecialist, LEVELS, pathSpecialists, removeSpecialist, specialistNameProblem, specialistRows, toggleSpecialist, type Draft, type Level } from '../../lib/workflowEdit';

const INPUT = 'w-full rounded-md border border-line bg-bg px-2.5 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-st-working/40 disabled:opacity-50';
const BTN = 'h-8 rounded-md border border-line px-3 text-sm font-medium hover:bg-raise disabled:pointer-events-none disabled:opacity-50';
const COLUMNS = 'grid grid-cols-[minmax(0,1fr)_repeat(3,2.75rem)] items-start gap-x-1';
const LEVEL_NAME: Record<Level, string> = { high: 'High', medium: 'Med', low: 'Low' };

/** What each built-in checks, said for a person. The reviewer's prompt is longer (lens-names.ts). */
const ABOUT: Record<string, string> = {
  security: 'Missing permission checks, unsafe input and leaked secrets.',
  'edge-cases': 'Empty or huge input, errors, timeouts and retries.',
  simplicity: 'Duplicated, unneeded or unused code.',
  tests: 'Changes with no test, or tests that cannot fail.',
  ux: 'Unclear messages, missing loading and error states, keyboard use.',
};

export function Specialists({ view, d, setD, disabled }: { view: WorkflowView; d: Draft; setD: (d: Draft) => void; disabled: boolean }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [focus, setFocus] = useState('');
  const rows = specialistRows(view, d.settings);
  const byPath = pathSpecialists(view);
  const required = rows.some((r) => LEVELS.some((l) => r.cells[l] === 'policy'));
  const problem = name.trim() ? specialistNameProblem(view, d.settings, name) : null;
  const ready = Boolean(name.trim() && focus.trim() && !problem);
  const add = () => {
    if (!ready) return;
    setD(addSpecialist(d, name, focus));
    setName('');
    setFocus('');
    setAdding(false);
  };
  return (
    <div className="flex flex-col gap-2">
      <div className={`${COLUMNS} text-xs text-dim`}>
        <span>Run it when the change’s risk is</span>
        {LEVELS.map((l) => (
          <span key={l} className="text-center">
            {LEVEL_NAME[l]}
          </span>
        ))}
      </div>
      <ul className="flex flex-col gap-2.5">
        {rows.map((r) => (
          <li key={r.id} className={COLUMNS}>
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm">
                <span className="truncate">{r.name}</span>
                {r.own && (
                  <button type="button" disabled={disabled} onClick={() => setD(removeSpecialist(d, r.id))} aria-label={`Remove ${r.name}`} title="Remove" className="rounded text-dim hover:text-ink disabled:opacity-50">
                    <X aria-hidden className="size-3.5" />
                  </button>
                )}
              </p>
              <p className="text-xs text-dim">{r.own ? r.about : (ABOUT[r.id] ?? r.about)}</p>
            </div>
            {LEVELS.map((level) => {
              const cell = r.cells[level];
              const label = `${r.name} on ${level}-risk changes`;
              return (
                <span key={level} className="flex h-5 items-center justify-center">
                  {cell === 'policy' ? (
                    <span role="img" aria-label={`${label}: required by your policy file`} title="Required by your policy file">
                      <Lock aria-hidden className="size-3.5 text-st-done" />
                    </span>
                  ) : cell === 'none' ? (
                    <span aria-hidden className="text-dim" title="Set this one in the policy file">
                      –
                    </span>
                  ) : (
                    <input type="checkbox" className="size-4 accent-st-done" aria-label={label} checked={cell === 'on'} disabled={disabled} onChange={() => setD(toggleSpecialist(view, d, level, r.id))} />
                  )}
                </span>
              );
            })}
          </li>
        ))}
      </ul>

      {adding ? (
        <div className="flex flex-col gap-2 rounded-md border border-line bg-raise/40 p-2.5">
          <input autoFocus aria-label="Specialist name" placeholder="Name, for example Payments" className={INPUT} value={name} disabled={disabled} onChange={(e) => setName(e.target.value)} />
          <textarea aria-label="What it looks for" placeholder="What should it check? For example: money rounding and double charges." rows={2} maxLength={2000} className={INPUT} value={focus} disabled={disabled} onChange={(e) => setFocus(e.target.value)} />
          {problem && <p className="text-xs text-st-needs">{problem}</p>}
          <div className="flex gap-2">
            <button type="button" className={BTN} disabled={disabled || !ready} onClick={add}>
              Add
            </button>
            <button type="button" className={BTN} onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" disabled={disabled} onClick={() => setAdding(true)} className="inline-flex items-center gap-1 self-start text-sm font-medium text-st-working hover:underline disabled:pointer-events-none disabled:opacity-50">
          <Plus aria-hidden className="size-3.5" />
          Add your own reviewer
        </button>
      )}

      <div className="flex flex-col gap-1 text-xs text-dim">
        {required && (
          <p className="flex items-center gap-1.5">
            <Lock aria-hidden className="size-3 shrink-0 text-st-done" />
            Your policy file requires this one, so you cannot untick it here.
          </p>
        )}
        {byPath.map((p) => (
          <p key={p.glob}>
            Your policy file also runs {p.names.join(', ')} when a change touches <code className="code">{p.glob}</code>.
          </p>
        ))}
        {!view.policySpecialists && <p>Masna could not read your policy file, so no locks are shown. What it requires still runs.</p>}
        <p>Every reviewer that runs adds one agent run, so the review takes longer and costs more. They use the Review step’s model.</p>
      </div>
    </div>
  );
}
