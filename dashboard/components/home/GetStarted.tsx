'use client';

import { Check, Copy, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { SetupCheck, SetupReport } from '@api/types.ts';
import { getJson } from '../../lib/api';
import { checkText, setupAction, setupSteps, type SetupStep } from '../../lib/setup';
import { useLive, useSession } from '../LiveProvider';
import { ApproverForm, BuildImage, ClaudeSignIn, KeyForm, PipelineForm, PolicyForm, useSetupWork, type SetupWork } from './SetupActions';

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

interface Doing extends SetupWork {
  /** Whether this dashboard may change settings: then checks come with their button. */
  edit: boolean;
  desktop: boolean;
  onSaved: () => Promise<void>;
}

function Fix({ check, doing }: { check: SetupCheck; doing: Doing }) {
  const action = doing.edit ? setupAction(check) : null;
  const { line, command } = checkText(check, { hasButton: action !== null, desktop: doing.desktop });
  const { work, reload, onSaved } = doing;
  const terminal = command && (
    <span className="flex flex-wrap items-center gap-2 text-xs text-dim">
      <span>{action ? 'Or in a terminal' : (WHO[check.fix!.who] ?? 'You')}:</span>
      <CopyCommand command={command} />
    </span>
  );
  return (
    <li className="flex min-w-0 flex-col gap-2">
      <span className={`break-words ${check.status === 'fix' ? 'text-ink' : 'text-dim'}`}>{line}</span>
      {action === 'build-image' && <BuildImage work={work} reload={reload} />}
      {action === 'claude' && <ClaudeSignIn work={work} reload={reload} onSaved={onSaved} />}
      {action === 'key' && (
        <KeyForm
          name={check.env!}
          onSaved={onSaved}
          hint={
            <>
              It is stored in your Masna folder on this computer and never shown again.{' '}
              <Link href="/settings#credentials" className="underline underline-offset-2 hover:text-ink">
                Where to get it
              </Link>
            </>
          }
        />
      )}
      {action === 'pipeline' && <PipelineForm work={work} reload={reload} onSaved={onSaved} />}
      {action === 'approver' && <ApproverForm onSaved={onSaved} />}
      {action === 'policy' ? <PolicyForm project={check.project} onReady={onSaved} terminal={terminal} /> : terminal}
    </li>
  );
}

function Step({ step, n, doing }: { step: SetupStep; n: number; doing: Doing }) {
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
          {!done && step.href && !(doing.edit && step.key === 'approver') && (
            <Link href={step.href} className="inline-flex h-7 items-center rounded-md border border-line bg-bg px-2.5 text-xs font-medium hover:bg-raise">
              {step.action}
            </Link>
          )}
        </div>
        {!done && step.checks.length > 0 && (
          <ul className="flex flex-col gap-3 text-sm">
            {step.checks.map((c) => (
              <Fix key={`${c.project}:${c.id}:${c.line}`} check={c} doing={doing} />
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
  const { hub } = useLive();
  const { session } = useSession();
  const setup = useSetupWork();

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
  }, []);

  // Look at the checks first, and again when a build or a sign-in ends.
  const ended = `${setup.work?.build?.endedAt ?? ''} ${setup.work?.signIn?.status === 'done'}`;
  useEffect(() => void load(false), [load, ended]);

  // A key, a project or the GitHub App changed, here or in another tab.
  useEffect(
    () =>
      hub?.subscribe((m) => {
        if (m === 'reconnected' || /^(config|github_app)\./.test(m.type)) void load(false);
      }),
    [hub, load],
  );

  if (!report || report.ready) return null;
  const steps = setupSteps(report);
  const left = steps.filter((s) => s.status === 'fix').length;
  if (hidden && left === 0) return null;

  const desktop = Boolean(session?.desktop);
  const doing: Doing = { ...setup, edit: Boolean(session?.can.config), desktop, onSaved: () => load(false) };

  return (
    <section aria-labelledby="get-started-h" className="flex flex-col gap-4 rounded-lg border border-line bg-panel px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="get-started-h" className="text-base font-semibold">
            Get started
          </h2>
          <p className="text-sm text-dim">
            {left ? `${left} step${left > 1 ? 's' : ''} left before Masna can run a task.` : 'Nothing is broken. Finish the optional steps to start tasks.'}
            {!desktop && (
              <>
                {' '}
                The same list is in <code className="code text-xs">masna doctor</code>, and <code className="code text-xs">masna setup</code> walks you through it.
              </>
            )}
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
          <Step key={s.key} step={s} n={i + 1} doing={doing} />
        ))}
      </ol>
    </section>
  );
}
