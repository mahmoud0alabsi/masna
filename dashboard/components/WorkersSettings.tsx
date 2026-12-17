'use client';

// Factory settings: how many jobs and agents run at once, and how big each agent container is.

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { QueueView, WorkerSettingsView } from '@api/types.ts';
import { postAction } from '../lib/api';
import { useSession } from './LiveProvider';
import { useApi } from './useApi';

const CARD = 'flex flex-col gap-3 rounded-lg border border-line bg-panel p-4';
const H2 = 'text-sm font-semibold';
const BTN = 'rounded-md border border-line px-3 py-1.5 text-sm hover:bg-raise disabled:opacity-50';
const INPUT = 'w-24 rounded-md border border-line bg-bg px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-st-run/40';

const FIELDS: { key: keyof WorkerSettingsView; label: string; hint: string; step: number; min: number; max: number; unit?: string }[] = [
  { key: 'jobs', label: 'Jobs at once', hint: 'Judging, merging, outcome checks, Linear sync. Quick, and mostly waiting on GitHub.', step: 1, min: 1, max: 32 },
  { key: 'agents', label: 'Agents at once', hint: 'Claude Code or Codex containers building and reviewing tasks. Minutes each, and they use your machine and your AI plan.', step: 1, min: 1, max: 16 },
  { key: 'containerCpus', label: 'CPUs per agent', hint: 'Docker --cpus for each agent container.', step: 0.5, min: 0.5, max: 64 },
  { key: 'containerMemoryGb', label: 'Memory per agent', hint: 'Docker --memory for each agent container.', step: 1, min: 1, max: 256, unit: 'GB' },
];

export function WorkersSettings({ editable }: { editable: boolean }) {
  const { session } = useSession();
  const { data, error } = useApi<QueueView>('/api/queue', { jobs: true });
  const [form, setForm] = useState<WorkerSettingsView | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (data && !form) setForm(data.settings);
  }, [data, form]);

  if (!data || !form) return <section className={CARD}>{error ? <p className="text-sm text-st-stuck">{error}</p> : <p className="text-sm text-dim">Loading workers…</p>}</section>;
  const m = data.machine;
  const changed = FIELDS.some((f) => form[f.key] !== data.settings[f.key]);
  const save = async (next: WorkerSettingsView) => {
    if (!session) return;
    setBusy(true);
    const r = await postAction('/api/factory/workers', { workers: next }, session.csrf);
    setBusy(false);
    setNote({ ok: r.ok, text: r.ok ? (r.note ?? 'Saved.') : (r.error ?? 'The factory refused.') });
    if (r.ok) setForm(next);
  };
  const suggestion = { ...form, ...data.suggested };
  const suggestionDiffers = data.suggested.jobs !== form.jobs || data.suggested.agents !== form.agents;

  return (
    <section id="workers" aria-labelledby="workers-h" className={CARD}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="workers-h" className={H2}>
          Workers
        </h2>
        <Link href="/queue" className="text-xs text-dim underline decoration-line underline-offset-2 hover:text-ink">
          See what they are doing
        </Link>
      </div>
      <p className="text-xs text-dim">
        This machine: {m.cpus} CPUs, {m.memoryGb} GB.{' '}
        {m.docker ? `Docker may use ${m.docker.cpus} CPUs and ${m.docker.memoryGb} GB (set in Docker Desktop → Settings → Resources).` : 'Docker is not running.'} Suggested here:{' '}
        <span className="text-ink">
          {data.suggested.jobs} jobs and {data.suggested.agents} agent{data.suggested.agents === 1 ? '' : 's'} at once
        </span>{' '}
        with {form.containerCpus} CPUs and {form.containerMemoryGb} GB per agent.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {FIELDS.map((f) => (
          <label key={f.key} className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{f.label}</span>
            <span className="flex items-center gap-2">
              <input
                type="number"
                className={`${INPUT} mono`}
                min={f.min}
                max={f.max}
                step={f.step}
                value={form[f.key]}
                disabled={!editable}
                onChange={(e) => setForm({ ...form, [f.key]: Number(e.target.value) })}
              />
              {f.unit && <span className="text-xs text-dim">{f.unit}</span>}
            </span>
            <span className="text-xs text-dim">{f.hint}</span>
          </label>
        ))}
      </div>
      {data.warnings.length > 0 && (
        <ul className="rounded-md border border-st-stuck/40 px-3 py-2 text-xs text-st-stuck">
          {data.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {editable && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={BTN} disabled={busy || !changed} onClick={() => save(form)}>
            Save
          </button>
          {suggestionDiffers && (
            <button type="button" className={BTN} disabled={busy} onClick={() => save(suggestion)}>
              Use the suggestion ({data.suggested.jobs} jobs, {data.suggested.agents} agent{data.suggested.agents === 1 ? '' : 's'})
            </button>
          )}
          <span className="text-xs text-dim">Applies at once; work already running finishes first. Saved in factory.yml under workers.</span>
        </div>
      )}
      {note && <p className={`text-sm ${note.ok ? 'text-dim' : 'text-st-stuck'}`}>{note.text}</p>}
    </section>
  );
}
