'use client';

import { Check, Copy, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { SetupCheck, SetupReport } from '@api/types.ts';
import { getJson } from '../../lib/api';
import { setupSteps, type SetupStep } from '../../lib/setup';

const HIDE_KEY = 'masna.getStarted.hidden';

function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-md border border-line bg-bg py-0.5 pl-2 pr-0.5">
      <code className="code truncate text-xs text-ink">{command}</code>
      <button type="button" onClick={copy} aria-label={copied ? 'Copied' : `Copy ${command}`} className="grid size-6 shrink-0 place-items-center rounded text-dim hover:bg-raise hover:text-ink">
        {copied ? <Check aria-hidden className="size-3.5" /> : <Copy aria-hidden className="size-3.5" />}
      </button>
    </span>
  );
}

const WHO: Record<string, string> = { you: 'You', cli: 'Run in a terminal', repo: 'In your repo' };

function Fix({ check }: { check: SetupCheck }) {
  return (
    <li className="flex flex-col gap-1">
      <span className={check.status === 'fix' ? 'text-ink' : 'text-dim'}>{check.line}</span>
      {check.fix?.command && (
        <span className="flex flex-wrap items-center gap-2 text-xs text-dim">
          <span>{WHO[check.fix.who] ?? 'You'}:</span>
          <CopyCommand command={check.fix.command} />
        </span>
      )}
    </li>
  );
}

function Step({ step, n }: { step: SetupStep; n: number }) {
  const done = step.status === 'ok';
  return (
    <li className="flex gap-3">
      <span
        aria-hidden
        className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold ${done ? 'bg-st-done text-bg' : step.status === 'warn' ? 'border border-st-needs text-st-needs' : 'border border-line text-dim'}`}
      >
        {done ? <Check className="size-3" /> : n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className={`font-medium ${done ? 'text-dim line-through decoration-line' : ''}`}>{step.title}</span>
          <span className="sr-only">{done ? '(done)' : step.status === 'warn' ? '(optional)' : '(to do)'}</span>
          {!done && step.href && (
            <Link href={step.href} className="inline-flex h-7 items-center rounded-md border border-line bg-bg px-2.5 text-xs font-medium hover:bg-raise">
              {step.action}
            </Link>
          )}
        </div>
        {!done && step.checks.length > 0 && (
          <ul className="flex flex-col gap-2 text-sm">
            {step.checks.map((c) => (
              <Fix key={`${c.project}:${c.id}:${c.line}`} check={c} />
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

/** Home's setup checklist: what is left before Masna can run a task, from the same checks as masna doctor. */
export function GetStarted() {
  const [report, setReport] = useState<SetupReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(false);

  const load = useCallback(async (refresh: boolean) => {
    setBusy(true);
    try {
      setReport(await getJson<SetupReport>(`/api/setup${refresh ? '?refresh=1' : ''}`));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    try {
      setHidden(localStorage.getItem(HIDE_KEY) === '1');
    } catch {
      /* storage blocked: show it */
    }
    void load(false);
  }, [load]);

  if (!report || report.ready) return null;
  const steps = setupSteps(report);
  const left = steps.filter((s) => s.status === 'fix').length;
  if (hidden && left === 0) return null;

  return (
    <section aria-labelledby="get-started-h" className="flex flex-col gap-4 rounded-lg border border-line bg-panel px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="get-started-h" className="text-base font-semibold">
            Get started
          </h2>
          <p className="text-sm text-dim">
            {left ? `${left} step${left > 1 ? 's' : ''} left before Masna can run a task.` : 'Nothing is broken. Finish the optional steps to start tasks.'} The same list is in{' '}
            <code className="code text-xs">masna doctor</code>, and <code className="code text-xs">masna setup</code> walks you through it.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void load(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-bg px-3 text-sm font-medium hover:bg-raise disabled:opacity-50"
          >
            <RefreshCw aria-hidden className={`size-3.5 ${busy ? 'animate-spin' : ''}`} />
            {busy ? 'Checking…' : 'Check again'}
          </button>
          {left === 0 && (
            <button
              type="button"
              onClick={() => {
                setHidden(true);
                try {
                  localStorage.setItem(HIDE_KEY, '1');
                } catch {
                  /* storage blocked: hidden for this visit */
                }
              }}
              className="h-8 rounded-lg px-3 text-sm text-dim hover:bg-raise hover:text-ink"
            >
              Hide
            </button>
          )}
        </div>
      </div>
      {error && <p className="text-sm text-st-stuck">Could not check: {error}</p>}
      <ol className="flex flex-col gap-3">
        {steps.map((s, i) => (
          <Step key={s.key} step={s} n={i + 1} />
        ))}
      </ol>
    </section>
  );
}
