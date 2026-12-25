'use client';

// This computer's settings: how many jobs and agents run at once, and how big each agent container is.

import { SkeletonRows } from './Skeleton';
import { SavedNote, SaveLabel } from './Saving';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { QueueView, WorkerSettingsView } from '@api/types.ts';
import { postAction } from '../lib/api';
import { useSession } from './LiveProvider';
import { useApi } from './useApi';
import { Row, SettingsSection } from './ProjectConfig';

const CARD = 'rounded-xl border border-line bg-sunk px-5 py-4';
const BTN = 'rounded-md border border-line-2 px-3 py-1.5 text-[13px] font-medium hover:bg-line disabled:opacity-50';
const INPUT = 'h-9 w-24 rounded-md border border-line-2 bg-panel px-2.5 text-[13px]';

const FIELDS: { key: keyof WorkerSettingsView; label: string; hint: string; step: number; min: number; max: number; unit?: string; suggest?: 'jobs' | 'agents' }[] = [
  { key: 'jobs', label: 'Jobs at once', hint: 'Judging, merging, outcome checks, Linear sync. Quick, and mostly waiting on GitHub.', suggest: 'jobs', step: 1, min: 1, max: 32 },
  { key: 'agents', label: 'Agents at once', hint: 'Agent containers building and reviewing tasks. Minutes each, and they use your computer and your AI plan.', suggest: 'agents', step: 1, min: 1, max: 16 },
  { key: 'containerCpus', label: 'CPUs per agent', hint: 'Docker --cpus for each agent container.', step: 0.5, min: 0.5, max: 64 },
  { key: 'containerMemoryGb', label: 'Memory per agent', hint: 'Docker --memory for each agent container.', step: 1, min: 1, max: 256, unit: 'GB' },
];

export function WorkersSettings({ editable }: { editable: boolean }) {
  const { session } = useSession();
  const { data, error, reload } = useApi<QueueView>('/api/queue', { jobs: true });
  const [form, setForm] = useState<WorkerSettingsView | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (data && !form) setForm(data.settings);
  }, [data, form]);

  if (!data || !form) return <section className={CARD}>{error ? <p className="text-[13px] text-bad">{error}</p> : <div role="status"><span className="sr-only">Loading workers</span><SkeletonRows rows={3} bare /></div>}</section>;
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
    setNote({ ok: r.ok, text: r.ok ? (r.note ?? 'Saved.') : (r.error ?? 'Masna refused.') });
  };
  const suggestion = { ...form, ...data.suggested };
  const suggestionDiffers = data.suggested.jobs !== form.jobs || data.suggested.agents !== form.agents;

  return (
    <SettingsSection
      id="workers"
      title="Workers"
      aside={
        <>
          This computer: {m.cpus} CPUs, {m.memoryGb} GB{m.docker ? ` · Docker may use ${m.docker.cpus} CPUs and ${m.docker.memoryGb} GB` : ' · Docker is not running'} ·{' '}
          <Link href="#queue" className="underline decoration-line underline-offset-2 hover:text-ink">
            See what they are doing
          </Link>
        </>
      }
    >
      {FIELDS.map((f) => (
        <Row key={f.key} title={f.label} hint={f.hint} htmlFor={`w-${f.key}`}>
          <span className="flex items-center gap-2">
            <input
              id={`w-${f.key}`}
              type="number"
              className={`${INPUT} code`}
              min={f.min}
              max={f.max}
              step={f.step}
              value={form[f.key]}
              disabled={!editable}
              onChange={(e) => setForm({ ...form, [f.key]: Number(e.target.value) })}
            />
            {f.unit && <span className="text-[13px] text-dim">{f.unit}</span>}
            {f.suggest && <span className="text-[13px] text-dim">suggested {data.suggested[f.suggest]}</span>}
          </span>
        </Row>
      ))}
      {data.warnings.length > 0 && (
        <ul role="alert" className="px-5 py-3 text-[13px] text-bad">
          {data.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {editable && (
        <div className="flex flex-wrap items-center gap-2 px-5 py-3">
          <button type="button" className="rounded-md bg-main px-3 py-1.5 text-[13px] font-medium text-on-main hover:opacity-90 disabled:opacity-40" disabled={busy || !changed} onClick={() => save(form)}>
            <SaveLabel busy={busy} idle="Save workers" />
          </button>
          {suggestionDiffers && (
            <button type="button" className={BTN} disabled={busy} onClick={() => save(suggestion)}>
              Use the suggestion ({data.suggested.jobs} jobs, {data.suggested.agents} agent{data.suggested.agents === 1 ? '' : 's'})
            </button>
          )}
          <span className="text-xs text-dim">Applies at once; work already running finishes first.</span>
          {note && (note.ok ? <SavedNote text={note.text} className="basis-full" /> : <span role="status" className="basis-full text-[13px] text-bad">{note.text}</span>)}
        </div>
      )}
    </SettingsSection>
  );
}
