'use client';

// The limits in Queue and limits: how many jobs and agents run at once, and how big each agent
// container is. They save together from their own button, and take effect at once.

import { useEffect, useState } from 'react';
import type { QueueView, WorkerSettingsView } from '@api/types.ts';
import { postAction } from '../lib/api';
import { answerOf, type Answer } from '../lib/settings';
import { useSession } from './LiveProvider';
import { SaveLabel } from './Saving';
import { Button } from './ui/button';
import { Feedback, FIELD, Group, SettingRow, Value } from './settings/parts';
import { BusyButton } from './Saving';

const FIELDS: { key: keyof WorkerSettingsView; label: string; hint: string; step: number; min: number; max: number; unit?: string; suggest?: 'jobs' | 'agents' }[] = [
  { key: 'jobs', label: 'Jobs at once', hint: 'Judging, merging, outcome checks and syncing. Quick, and mostly waiting on GitHub.', suggest: 'jobs', step: 1, min: 1, max: 32 },
  { key: 'agents', label: 'Agents at once', hint: 'Agent containers building and reviewing tasks. Minutes each, on your computer and your AI plan.', suggest: 'agents', step: 1, min: 1, max: 16 },
  { key: 'containerCpus', label: 'CPUs per agent', hint: 'Docker --cpus for each agent container.', step: 0.5, min: 0.5, max: 64 },
  { key: 'containerMemoryGb', label: 'Memory per agent', hint: 'Docker --memory for each agent container.', step: 1, min: 1, max: 256, unit: 'GB' },
];

export function WorkersSettings({ data, reload, editable }: { data: QueueView; reload: () => Promise<void>; editable: boolean }) {
  const { session } = useSession();
  const [form, setForm] = useState<WorkerSettingsView>(data.settings);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Answer | null>(null);
  // What is shown first may be the last answer: take the settings again when they turn out different.
  const stored = JSON.stringify(data.settings);
  useEffect(() => setForm(data.settings), [stored]); // eslint-disable-line react-hooks/exhaustive-deps

  const m = data.machine;
  const changed = FIELDS.some((f) => form[f.key] !== data.settings[f.key]);
  const save = async (next: WorkerSettingsView) => {
    if (!session) return;
    setBusy(true);
    const r = await postAction('/api/factory/workers', { workers: next }, session.csrf);
    if (r.ok) {
      setForm(next);
      await reload();
    }
    setBusy(false);
    setNote(answerOf(r, 'Saved.'));
  };
  const suggestion = { ...form, ...data.suggested };
  const suggestionDiffers = data.suggested.jobs !== form.jobs || data.suggested.agents !== form.agents;

  return (
    <>
      <Group id="workers" label="Limits" aside={`This computer has ${m.cpus} CPUs and ${m.memoryGb} GB${m.docker ? `; Docker may use ${m.docker.cpus} CPUs and ${m.docker.memoryGb} GB` : ''}`} />
      {FIELDS.map((f) => (
        <SettingRow key={f.key} label={f.label} hint={f.hint} htmlFor={`w-${f.key}`}>
          <span className="flex items-center gap-2">
            {f.suggest && data.suggested[f.suggest] !== form[f.key] && <span className="text-dim">suggested {data.suggested[f.suggest]}</span>}
            {editable ? (
              <input
                id={`w-${f.key}`}
                type="number"
                className={`${FIELD} code w-20`}
                min={f.min}
                max={f.max}
                step={f.step}
                value={form[f.key]}
                onChange={(e) => setForm({ ...form, [f.key]: Number(e.target.value) })}
              />
            ) : (
              <Value>{form[f.key]}</Value>
            )}
            {f.unit && <span className="text-dim">{f.unit}</span>}
          </span>
        </SettingRow>
      ))}
      {data.warnings.length > 0 && (
        <ul role="alert" className="flex flex-col gap-1 py-3 text-bad">
          {data.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {editable && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2 py-3">
          <Button type="button" disabled={busy || !changed} onClick={() => save(form)}>
            <SaveLabel busy={busy} idle="Save limits" />
          </Button>
          {suggestionDiffers && (
            <BusyButton variant="outline" disabled={busy} onClick={() => save(suggestion)}>
              Use the suggestion ({data.suggested.jobs} jobs, {data.suggested.agents} agent{data.suggested.agents === 1 ? '' : 's'})
            </BusyButton>
          )}
          {note ? <Feedback note={note} className="ml-1" /> : <span className="ml-1 text-dim">Applies at once; work already running finishes first.</span>}
        </div>
      )}
    </>
  );
}
