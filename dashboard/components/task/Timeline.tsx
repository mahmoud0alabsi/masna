'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { HistoryStep } from '@api/types.ts';
import { ago } from '../../lib/format';
import { groupHistory } from '../../lib/pipeline';
import type { Tone } from '../../lib/projects';

const TONE: Record<HistoryStep['kind'], Tone> = { done: 'done', now: 'working', needs: 'needs', stuck: 'stuck', info: 'idle' };
const DOT: Record<Tone, string> = { done: 'bg-st-done', working: 'bg-st-working', needs: 'bg-st-needs', stuck: 'bg-st-stuck', idle: 'bg-st-idle' };
const KIND_WORD: Record<HistoryStep['kind'], string> = { done: 'Done', now: 'Now', needs: 'Needs you', stuck: 'Stuck', info: 'Note' };
const LINK = 'text-xs text-st-working underline underline-offset-2';

function StepLink({ label, href }: { label: string; href: string }) {
  if (href.startsWith('#')) return <a href={href} className={LINK}>{label}</a>;
  if (href.startsWith('/')) return <Link href={href} className={LINK}>{label}</Link>;
  return (
    <a href={href} target="_blank" rel="noreferrer" className={LINK}>
      {label}
    </a>
  );
}

function LogPath({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(path);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-dim">
      <span>Agent log stored on the factory machine:</span>
      <span className="flex min-w-0 items-center gap-1">
        <code className="mono truncate text-ink" title={path}>
          {path}
        </code>
        <button
          type="button"
          onClick={copy}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded text-dim hover:bg-raise hover:text-ink focus-visible:outline-2 focus-visible:outline-st-working"
          aria-label={copied ? 'Path copied' : 'Copy the log path'}
        >
          {copied ? <Check aria-hidden className="size-3.5" /> : <Copy aria-hidden className="size-3.5" />}
        </button>
      </span>
    </div>
  );
}

/** The task's history, newest first, grouped under the stage each step belongs to, on one rail. */
export function Timeline({ history, now }: { history: HistoryStep[]; now: number }) {
  if (history.length === 0) return <p className="text-sm text-dim">Nothing has happened yet.</p>;
  const groups = groupHistory(history);
  return (
    <ol className="relative flex flex-col before:absolute before:top-2 before:bottom-2 before:left-[5px] before:border-l before:border-line">
      {groups.map((g, gi) => (
        <li key={`${g.stage}-${gi}`} className="relative pb-4 pl-6 last:pb-0">
          <h3 className="mono mb-1.5 text-[11px] uppercase tracking-wide text-dim">{g.title}</h3>
          <ol className="flex flex-col gap-2.5">
            {g.steps.map((s, si) => {
              const tone = TONE[s.kind];
              return (
                <li key={`${s.at}-${si}`} className="relative">
                  <span
                    aria-hidden
                    className={`absolute top-1.5 -left-6 size-[11px] rounded-full border-2 border-panel ${DOT[tone]} ${s.kind === 'now' ? 'sf-pulse' : ''}`}
                  />
                  <p className="text-sm text-ink">
                    <span className="sr-only">{KIND_WORD[s.kind]}: </span>
                    {s.text}
                  </p>
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-dim">
                    <span>{s.actor}</span>
                    <span aria-hidden>·</span>
                    <time dateTime={s.at} title={new Date(s.at).toLocaleString()} className="mono">
                      {ago(s.at, now)}
                    </time>
                    {s.links.map((l) => (
                      <StepLink key={l.href + l.label} {...l} />
                    ))}
                  </p>
                  {s.logPath && <LogPath path={s.logPath} />}
                </li>
              );
            })}
          </ol>
        </li>
      ))}
    </ol>
  );
}
