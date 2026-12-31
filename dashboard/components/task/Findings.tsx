'use client';

// What the reviewer and the challenger found: what is worth a look first, each as one sentence
// with who raised it and who agreed; what is settled (minor and talked down, or set aside by the
// person) folds away under it. Each finding can be handed to the fix agent or set aside; which of
// those a finding offers, and the split, are decided in lib/findings.ts.

import { ArrowUpRight, ChevronRight, LoaderCircle } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { TaskDetail } from '@api/types.ts';
import { refusalText, taskAsk } from '../../lib/api';
import { findingLink, findingOffer, findingView, fixPickLabel, severityLabel, type FindingLayout, type FindingRow, type ViewRow } from '../../lib/findings';
import { readStored, store } from '../../lib/stored';
import { Seg } from '../Seg';
import Link from 'next/link';
import { taskHref } from '../../lib/route';
import { useRoute } from '../useRoute';
import { useSession } from '../LiveProvider';
import { SaveLabel } from '../Saving';
import { InlineMarkdown } from '../Markdown';
import { ProblemFix } from './ProblemFix';
import { Button } from '../ui/button';
import { useQueryParam } from '../useQuery';

type Asked = 'fix' | 'dismiss' | 'restore';

/** The findings ticked to be fixed together: one request, so one fix round, for all of them. */
type Picks = { task: number; keys: ReadonlySet<string>; toggle: (key: string) => void; clear: () => void };
const PicksContext = createContext<Picks | null>(null);

/**
 * Holds the ticked findings of one task for everything inside it: the list on Review, the notes
 * under lines in Changes, and the bar that sends them together (`FixPicksBar`). Asking for a fix
 * moves the task on at once, so findings sent one by one would each cost a round of their own.
 */
export function FixPicks({ task, state, valid, children }: {
  task: number;
  state: string;
  /** Keys of the findings that can still be sent: a tick on anything else is dropped. */
  valid: readonly string[];
  children: ReactNode;
}) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const validKey = valid.join('\n');
  const keys = useMemo(() => new Set([...picked].filter((k) => valid.includes(k))), [picked, validKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setPicked(new Set()), [task, state]);
  const toggle = useCallback((key: string) => {
    setPicked((old) => {
      const next = new Set(old);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);
  const clear = useCallback(() => setPicked(new Set()), []);
  const value = useMemo(() => ({ task, keys, toggle, clear }), [task, keys, toggle, clear]);
  return <PicksContext.Provider value={value}>{children}</PicksContext.Provider>;
}

/**
 * The bar that sends the ticked findings, there only while something is ticked. It has no place of
 * its own: it goes in the task's bottom dock, straight above the action bar, so it sits on top of
 * that bar however tall the bar is.
 */
export function FixPicksBar({ className = '' }: { className?: string }) {
  const picks = useContext(PicksContext);
  const { session } = useSession();
  const route = useRoute();
  const [, setTab] = useQueryParam('tab', '');
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const count = picks?.keys.size ?? 0;
  const [made, setMade] = useState<{ task: number; href: string; num: number } | null>(null);
  // A refusal was about what was ticked then.
  useEffect(() => setRefused(null), [picks?.keys]);
  if (!picks) return null;
  if (count === 0) {
    if (made?.task !== picks.task) return null;
    return (
      <p role="status" className={`w-fit max-w-[calc(100%-1.5rem)] rounded-[10px] bg-panel px-3 py-2 text-[13px] shadow-pop ring-1 ring-line ring-inset ${className}`}>
        Follow-up task made: <Link className="underline" href={made.href}>task #{made.num}</Link>
      </p>
    );
  }
  const followUp = async () => {
    if (!session || busy) return;
    setBusy(true);
    setRefused(null);
    const r = await taskAsk.followUp(picks.task, [...picks.keys], session.csrf);
    setBusy(false);
    if (!r.ok || !r.num) return setRefused(refusalText(r));
    // The new task is in the same project as the one on screen.
    setMade({ task: picks.task, num: r.num, href: route && 'project' in route && route.project ? taskHref(route.project, r.num) : `/tasks` });
    picks.clear();
  };
  const send = async () => {
    if (!session || busy) return;
    setBusy(true);
    setRefused(null);
    const r = await taskAsk.fix(picks.task, [...picks.keys], session.csrf);
    setBusy(false);
    if (!r.ok) return setRefused(refusalText(r));
    picks.clear();
    setTab('');
    window.dispatchEvent(new PopStateEvent('popstate'));
  };
  return (
    <div role="region" aria-label="Findings to fix" className={`flex w-fit max-w-[calc(100%-1.5rem)] flex-col gap-1.5 rounded-[10px] bg-panel px-3 py-2 shadow-pop ring-1 ring-line ring-inset ${className}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] text-dim">{fixPickLabel(count)}</span>
        <Button type="button" size="sm" disabled={busy || !session} onClick={() => void send()}>
          <SaveLabel busy={busy} busyText="Asking…" idle={count === 1 ? 'Ask agent to fix it' : `Ask agent to fix all ${count}`} />
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={busy || !session} title="A new task for these, to run after this pull request is merged" onClick={() => void followUp()}>
          Make a follow-up task
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={picks.clear}>
          Clear
        </Button>
      </div>
      {refused && (
        <p role="alert" className="max-w-[60ch] text-xs [overflow-wrap:anywhere] text-bad">
          {refused}
        </p>
      )}
    </div>
  );
}
const ACCEPTED: Record<Asked, string> = { fix: 'Sent to the agent.', dismiss: 'Set aside.', restore: 'Brought back.' };

/**
 * "Ask agent to fix" and "Not a problem" for one finding ("Bring back" once it is set aside), with
 * whatever comes after them (`children`: a link to the code). A press sends one request; the
 * buttons wait for the engine's answer, and only an accepted one changes what is shown. A refusal
 * shows the engine's reason under the buttons.
 */
export function FindingActions({ task, state, finding, asks, settled, className = '', children }: {
  /** The task's number. */
  task: number;
  /** The task's state: the actions are there only while it waits for the person. */
  state: string;
  /** The finding as the API gives it, or as a row of the list: its `key` names it in the request. */
  finding: { key?: string; dismissed?: unknown };
  /** What may be asked on this task now (TaskDetail.asks). Without it, everything is offered and the engine answers. */
  asks?: TaskDetail['asks'] | null;
  /** The challenger already rated it lower: it needs no setting aside. */
  settled?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const { session } = useSession();
  const picks = useContext(PicksContext);
  const [, setTab] = useQueryParam('tab', '');
  const [busy, setBusy] = useState<Asked | null>(null);
  const [accepted, setAccepted] = useState<Asked | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const key = finding.key;
  const isDismissed = Boolean(finding.dismissed);
  // Once the page has the engine's new answer, what was accepted shows in the list itself.
  useEffect(() => {
    setAccepted(null);
    setRefused(null);
  }, [key, isDismissed, state]);

  const offer = findingOffer(finding, state, asks, settled);
  if (!key || (!offer.fix && !offer.dismiss && !offer.restore)) return children ? <div className={`flex flex-wrap items-center gap-2 ${className}`}>{children}</div> : null;

  const run = async (what: Asked) => {
    if (!session || busy) return;
    setBusy(what);
    setRefused(null);
    const r = what === 'fix' ? await taskAsk.fix(task, [key], session.csrf) : await taskAsk[what](task, key, session.csrf);
    setBusy(null);
    if (!r.ok) return setRefused(refusalText(r));
    setAccepted(what);
    if (what === 'fix') {
      // The page goes back to the tab the task opens on, which is where the agent's work shows.
      setTab('');
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  };

  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
      <div className="flex flex-wrap items-center gap-2">
        {accepted ? (
          <span role="status" className="text-[12.5px] text-dim">
            {ACCEPTED[accepted]}
          </span>
        ) : (
          <>
            {offer.fix && picks && offer.fix.blocked === null && (
              <label className="sf-tap flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-[12.5px] text-dim hover:text-ink">
                <input type="checkbox" className="size-3.5 accent-[var(--main)]" checked={picks.keys.has(key)} onChange={() => picks.toggle(key)} />
                Fix with others
              </label>
            )}
            {offer.fix && !(picks && picks.keys.size > 0) && (
              <Button type="button" variant="outline" size="sm" disabled={busy !== null || offer.fix.blocked !== null || !session} aria-describedby={offer.fix.blocked ? `no-fix-${task}` : undefined} onClick={() => void run('fix')}>
                <SaveLabel busy={busy === 'fix'} busyText="Asking…" idle="Ask agent to fix" />
              </Button>
            )}
            {offer.dismiss && (
              <Button type="button" variant="ghost" size="sm" disabled={busy !== null || !session} onClick={() => void run('dismiss')}>
                <SaveLabel busy={busy === 'dismiss'} idle="Not a problem" />
              </Button>
            )}
            {offer.restore && (
              <Button type="button" variant="ghost" size="sm" disabled={busy !== null || !session} onClick={() => void run('restore')}>
                <SaveLabel busy={busy === 'restore'} idle="Bring back" />
              </Button>
            )}
          </>
        )}
        {children}
      </div>
      {refused && (
        <p role="alert" className="max-w-[46ch] text-xs [overflow-wrap:anywhere] text-bad">
          {refused}
        </p>
      )}
    </div>
  );
}

function Row({ f, href, task, state, asks, settled }: { f: ViewRow; href: string | null; task?: number; state?: string; asks?: TaskDetail['asks'] | null; settled?: boolean }) {
  const blocking = f.severity === 'Blocking';
  const code = href && (
    <Button asChild variant="link" size="sm" className="px-1">
      <a href={href} target="_blank" rel="noreferrer">
        Show in code
        <ArrowUpRight aria-hidden className="size-3.5" />
      </a>
    </Button>
  );
  // Once merged, one nobody called fixed went in as it was.
  const open = !f.status || f.status.startsWith('Raised') || f.status === 'Open' || f.status === 'Being fixed';
  const status = state === 'done' && open && !f.dismissed ? 'Not fixed before merge' : f.status;
  // Where a finding stands in a fix run is a label at the side; the rest is said under the text.
  const chip = state !== 'done' && (status === 'Being fixed' || status === 'Open') ? status : null;
  // Under the text, and beside it only where that still leaves the text a full measure.
  const acts = 'col-start-2 @[900px]/found:col-start-3 @[900px]/found:max-w-[400px] @[900px]/found:items-end @[900px]/found:[&>div]:justify-end';
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 border-t border-line py-[11px] @[900px]/found:grid-cols-[auto_minmax(0,1fr)_auto]">
      <span className={`mt-px inline-flex h-5 items-center rounded-sm px-[7px] text-[11.5px] font-medium ${f.dismissed ? 'bg-sunk text-dim' : blocking ? 'bg-bad-bg text-bad' : 'bg-you-bg text-you'}`}>{severityLabel(f)}</span>
      <div className="min-w-0 text-[13px] [overflow-wrap:anywhere]">
        <p className={`font-medium ${f.dismissed ? 'text-dim' : ''}`}>
          <InlineMarkdown text={f.title} />
        </p>
        {f.problem && <ProblemFix problem={f.problem} fix={f.fix} />}
        {f.rest && (
          <p className="mt-0.5 line-clamp-3 text-dim" title={f.rest}>
            <InlineMarkdown text={f.rest} />
          </p>
        )}
        <p className="mt-0.5 text-[12.5px] text-dim">
          {f.dismissed && 'Dismissed by you. '}
          {status && !chip && !f.dismissed && <span className={`font-medium ${status === 'Not fixed before merge' ? 'text-ink' : 'text-dim'}`}>{status}. </span>}
          {f.who} {f.where && <span className="code text-xs">{f.where}</span>}
        </p>
        {f.challenge && <p className="mt-0.5 text-[12.5px] text-dim">Challenger: {f.challenge}</p>}
      </div>
      {chip ? (
        <div className={acts}>
          <span className={`inline-flex h-5 w-fit items-center gap-1 rounded-sm px-[7px] text-[11.5px] font-medium ${chip === 'Being fixed' ? 'bg-masna-bg text-masna' : 'bg-sunk text-dim'}`}>
            {chip === 'Being fixed' && <LoaderCircle aria-hidden className="size-3 animate-spin motion-reduce:animate-none" />}
            {chip}
          </span>
          {code}
        </div>
      ) : task !== undefined && state !== undefined ? (
        <FindingActions task={task} state={state} finding={f} asks={asks} settled={settled} className={acts}>
          {code}
        </FindingActions>
      ) : (
        code && <div className={acts}>{code}</div>
      )}
    </li>
  );
}

const LAYOUT_KEY = 'sf:findings-layout';

export function Findings({ findings, history, repo, commit, rounds, task, state, asks }: {
  /** The task's findings as they stand. */
  findings: TaskDetail['task']['findings'];
  /** Once a second round has run: every finding by the round that raised it. */
  history?: TaskDetail['findingRounds'];
  repo?: string | null;
  commit?: string | null;
  /** Fix rounds the task used, when any. */
  rounds?: string;
  /** The task's number and state, and what may be asked on it: with them each finding has its actions. */
  task: number;
  state: string;
  asks?: TaskDetail['asks'] | null;
}) {
  const [layout, setLayout] = useState<FindingLayout>('sections');
  useEffect(() => {
    if (readStored(LAYOUT_KEY) === 'list') setLayout('list');
  }, []);
  const pick = (v: FindingLayout) => {
    setLayout(v);
    store(LAYOUT_KEY, v);
  };
  const view = findingView(findings, history, state, layout);
  const href = (f: FindingRow) => findingLink(repo, commit, f);
  const all = [...view.sections.flatMap((s) => s.rows), ...view.folded];
  // One line says why the agent cannot be asked, instead of every row saying it.
  const noFix = state === 'pr_open' && asks?.fix && all.some((f) => f.key && !f.dismissed) ? asks.fix : null;
  const list = (rows: ViewRow[], settled?: boolean) => (
    <ul>
      {rows.map((f, i) => (
        <Row key={f.key ?? i} f={f} href={href(f)} task={task} state={state} asks={asks} settled={settled && !f.dismissed} />
      ))}
    </ul>
  );
  return (
    <section id="findings" aria-labelledby="findings-h" className="@container/found scroll-mt-24">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 id="findings-h" className="flex items-center gap-2 text-[13px] font-[550]">
          What the reviewers found
          {view.worth > 0 && <span className="rounded-full bg-you-bg px-2 text-xs leading-5 font-semibold text-you tabular-nums">{view.worth}</span>}
        </h3>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-xs text-dim">
            {view.count}
            {rounds ? `, after ${rounds}` : ''}
          </span>
          {view.worth > 1 && <Seg<FindingLayout> label="How findings are listed" value={layout} onChange={pick} options={[{ value: 'sections', label: 'Sections' }, { value: 'list', label: 'One list' }]} />}
        </span>
      </div>
      {noFix && (
        <p id={`no-fix-${task}`} className="mb-2 text-xs text-dim">
          The agent cannot be asked to fix these: {noFix}
        </p>
      )}
      {view.sections.map((s) => (
        <div key={s.title || 'all'} className="mt-3 first-of-type:mt-0">
          {s.title && (
            <h4 className="mb-1 flex items-center gap-1.5 text-xs font-[550] text-dim">
              {s.title}
              <span className="rounded-full bg-sunk px-1.5 text-[11px] leading-4 tabular-nums">{s.rows.length}</span>
            </h4>
          )}
          {list(s.rows)}
        </div>
      ))}
      {view.worth === 0 && <p className="border-t border-line py-[11px] text-[13px] text-dim">{view.folded.length ? 'Nothing is left that is worth a look.' : 'The reviewers left no notes.'}</p>}
      {view.folded.length > 0 && (
        <details className="group border-t border-line">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 py-2.5 text-[13px] text-dim hover:text-ink [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden className="size-3.5 transition-transform group-open:rotate-90" />
            {view.foldedLabel}
          </summary>
          {list(view.folded, true)}
        </details>
      )}
    </section>
  );
}
