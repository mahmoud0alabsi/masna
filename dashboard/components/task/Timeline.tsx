'use client';

import { CHIP_BASE } from '../../lib/chip';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowUpDown, Check, ChevronDown, ChevronRight, CircleCheck, CircleHelp, Clock, Dot, Eye, GitBranch, GitMerge, GitPullRequest, LoaderCircle,
  Feather, FlaskConical, MousePointerClick, Shield, Split,
  MessageSquare, Pause, Pencil, RotateCcw, TriangleAlert, User, X, type LucideIcon,
} from 'lucide-react';
import type { HistoryIcon, HistoryStep, SpecialistStep } from '@api/types.ts';
import { ago, durationText } from '../../lib/format';
import { STAGE_TITLES } from '../../lib/pipeline';
import { useNow } from '../useNow';
import { lastDuration, stepDuration, timelineGroups, timer, waitText, type TimelineGroup, type TimelineRow, type TimelineWait } from '../../lib/timeline';

const LINK = 'sf-tap text-xs text-masna underline underline-offset-2';
const ORDER_KEY = 'sf-timeline-order';
const DETAIL_KEY = 'sf-timeline-detail';

/** The agent working right now: its run and the latest thing it is doing. */
export interface LiveAgent {
  runId: number;
  text: string;
}

/** How the task stands, for the card on top. */
export interface TimelineHead {
  state: string;
  stuckReason: string | null;
  /** "Merged by you", "Cancelled": how a finished task ended. */
  outcome: string;
  finished: boolean;
  tookMs: number;
  /** Set while an open PR waits and nothing runs: what for, and whether it is you. */
  waitingOn?: { title: string; you: boolean };
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const clockSec = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

type Look = { icon: LucideIcon; node: string; text?: string; big?: boolean };
const SOLID = 'border-transparent text-panel';
/** A step's circle on the rail: its kind first, then what it is about. Shape and colour, never colour alone. */
function look(s: HistoryStep): Look {
  if (s.kind === 'now') return { icon: LoaderCircle, node: `${SOLID} bg-masna ring-4 ring-masna/20`, text: 'font-semibold' };
  if (s.kind === 'needs') return { icon: TriangleAlert, node: `${SOLID} bg-you`, text: 'font-semibold' };
  if (s.kind === 'stuck') return { icon: X, node: `${SOLID} bg-bad`, text: 'font-semibold text-bad' };
  if (s.replaced) return { icon: Check, node: 'border-line bg-panel text-dim', text: 'text-dim line-through decoration-dim/60' };
  const byIcon: Partial<Record<HistoryIcon, Look>> = {
    warn: { icon: TriangleAlert, node: 'border-you bg-panel text-you', text: 'font-semibold' },
    retry: { icon: RotateCcw, node: 'border-you bg-you-bg text-you' },
    conflict: { icon: GitBranch, node: 'border-you bg-panel text-you', text: 'font-semibold' },
    ci: { icon: TriangleAlert, node: 'border-you bg-panel text-you', text: 'font-semibold' },
    comment: { icon: MessageSquare, node: 'border-you bg-panel text-you', text: 'font-semibold' },
    edit: { icon: Pencil, node: 'border-you bg-panel text-you', text: 'font-semibold' },
    person: { icon: User, node: 'border-agent bg-panel text-agent' },
    pr: { icon: GitPullRequest, node: 'border-masna bg-panel text-masna', text: 'font-semibold' },
    merge: { icon: GitMerge, node: `${SOLID} bg-ok` },
  };
  if (s.icon && byIcon[s.icon]) return byIcon[s.icon]!;
  if (s.kind === 'done') return { icon: CircleCheck, node: 'border-transparent bg-panel text-ok', big: true };
  return { icon: Dot, node: 'border-line bg-panel text-dim' };
}

function StepLink({ label, href }: { label: string; href: string }) {
  if (href.startsWith('#')) return <a href={href} className={LINK}>{label}</a>;
  if (href.startsWith('/')) return <Link href={href} className={LINK}>{label}</Link>;
  return (
    <a href={href} target="_blank" rel="noreferrer" className={LINK}>
      {label}
    </a>
  );
}

/** Opens what the agent behind a step did, live or afterwards. */
function WatchButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="sf-tap inline-flex h-5 items-center gap-1 rounded border border-line-2 px-1.5 text-[11px] text-dim hover:bg-sunk hover:text-ink focus-visible:outline-2 focus-visible:outline-main"
    >
      <Eye aria-hidden className="size-3" />
      {label}
    </button>
  );
}

const LENS_ICON: Record<string, LucideIcon> = { security: Shield, 'edge cases': Split, simplicity: Feather, tests: FlaskConical, ux: MousePointerClick };

/** The specialists that read the change after the main reviewer, one line each under its step. */
function Specialists({ list, onWatch }: { list: SpecialistStep[]; onWatch?: (run: number) => void }) {
  return (
    <div className="mt-1.5 rounded-md border border-line">
      <p className="border-b border-line px-2 py-1 text-[11px] font-semibold text-dim">
        {list.length} specialist{list.length === 1 ? '' : 's'}
      </p>
      <ul className="divide-y divide-line">
        {list.map((r) => {
          const Icon = LENS_ICON[r.name.toLowerCase()] ?? Eye;
          return (
            <li key={r.name} className="grid grid-cols-[14px_minmax(0,1fr)_auto] items-start gap-x-2 px-2 py-1.5 text-xs">
              <Icon aria-hidden className="mt-0.5 size-3.5 text-dim" />
              <div className="min-w-0">
                <p className="font-semibold text-ink">{r.name}</p>
                {r.note && <p className="text-dim">{r.note}</p>}
              </div>
              <span className="flex items-center gap-2 text-dim">
                {r.running ? (
                  <span className="font-semibold text-masna">Running</span>
                ) : r.failed ? (
                  <span className="font-semibold text-bad">Failed</span>
                ) : (
                  r.findings !== undefined && (
                    <span className={r.findings ? 'font-semibold text-you' : ''}>{r.findings ? `${r.findings} finding${r.findings === 1 ? '' : 's'}` : 'No findings'}</span>
                  )
                )}
                {r.durationMs !== undefined && <span className="mono">{stepDuration(r.durationMs)}</span>}
                {r.runId && onWatch && <WatchButton label={r.running ? 'Watch' : 'Replay'} onClick={() => onWatch(r.runId!)} />}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const KIND_WORD: Record<HistoryStep['kind'], string> = { done: 'Done', now: 'Now', needs: 'Needs you', stuck: 'Stuck', info: 'Note' };

function Row({ row, now, history, onWatch }: { row: TimelineRow; now: number; history: HistoryStep[]; onWatch?: (run: number) => void }) {
  const s = row.step;
  const l = look(s);
  const Icon = l.icon;
  const chip = s.chip ?? STAGE_TITLES[s.stage];
  const running = s.kind === 'now';
  const actor = s.actor && s.actor !== 'Factory' ? s.actor : null;
  const prior = running ? lastDuration(history, s) : undefined;
  return (
    <li data-at={s.at} className="relative grid grid-cols-[44px_22px_minmax(0,1fr)] gap-x-2 py-1.5">
      <time dateTime={s.at} title={`${new Date(s.at).toLocaleString()} · ${ago(s.at, now)}`} className="mono text-right font-mono text-[11.5px] leading-5 text-dim">
        {clock(s.at)}
      </time>
      <span aria-hidden className={`relative z-10 grid size-[22px] place-items-center rounded-full border-[1.5px] ${l.node}`}>
        <Icon className={`${l.big ? 'size-[21px]' : 'size-3'} ${running ? 'animate-spin motion-reduce:animate-none' : ''}`} strokeWidth={l.big ? 1.8 : 2.4} />
      </span>
      <div className="min-w-0">
        {/* On a phone a long line keeps the width and its time and step drop under it. */}
        <p className="flex items-start justify-between gap-x-2 gap-y-0.5 text-sm leading-5 max-sm:flex-wrap">
          <span className={`min-w-0 ${l.text ?? ''}`}>
            <span className="sr-only">{KIND_WORD[s.kind]}: </span>
            {s.text}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {running ? (
              <span className="mono inline-flex items-center gap-1 text-xs font-semibold text-masna">
                <Clock aria-hidden className="size-3" />
                {`${timer(now - Date.parse(s.at))} so far`}
              </span>
            ) : (
              s.durationMs !== undefined && (
                <span className="mono inline-flex items-center gap-1 text-xs text-dim">
                  <Clock aria-hidden className="size-3" />
                  <span className="sr-only">Ran for </span>
                  {stepDuration(s.durationMs)}
                </span>
              )
            )}
            {s.replaced && <span className="rounded bg-sunk px-1 text-[10.5px] leading-4 font-semibold text-dim">replaced</span>}
            {chip && <span className="min-w-14 rounded border border-line px-1.5 text-center text-[10.5px] leading-4 text-dim">{chip}</span>}
          </span>
        </p>
        {s.note && <p className="text-xs text-dim">{s.note}</p>}
        {s.reviewers && (
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-dim">
            <span className="font-medium text-ink">Main reviewer</span>
            {s.links.map((x) => (
              <StepLink key={x.href + x.label} {...x} />
            ))}
            {s.runId && onWatch && <WatchButton label="Replay" onClick={() => onWatch(s.runId!)} />}
          </p>
        )}
        {s.reviewers && <Specialists list={s.reviewers} onWatch={onWatch} />}
        {row.repeats.length > 0 && (
          <p className="text-xs italic text-dim">
            Same {row.repeats.length === 1 ? 'once' : `${row.repeats.length} times`} before, at {row.repeats.map(clock).join(', ')}
          </p>
        )}
        {!s.reviewers && (actor || prior !== undefined || s.links.length > 0 || s.runId) && (
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-dim">
            {actor && <span className={`font-medium ${actor === 'You' ? 'text-agent' : 'text-ink'}`}>{actor}</span>}
            {prior !== undefined && <span className="mono">{`last time ${stepDuration(prior)}`}</span>}
            {s.links.map((x) => (
              <StepLink key={x.href + x.label} {...x} />
            ))}
            {s.runId && onWatch && <WatchButton label={running ? 'Watch' : 'Replay'} onClick={() => onWatch(s.runId!)} />}
          </p>
        )}
      </div>
    </li>
  );
}

/** Time when no step ran. The span sits in the time column and the rail turns dotted, so it never reads as a step's run time. */
function Wait({ wait }: { wait: TimelineWait }) {
  const Icon = wait.on === 'you' ? User : wait.on === 'pr' ? GitPullRequest : wait.on === 'unknown' ? CircleHelp : Pause;
  const tone = wait.on === 'you' ? 'text-agent' : 'text-dim';
  return (
    <li className={`relative z-10 grid h-9 grid-cols-[44px_22px_minmax(0,1fr)] items-center gap-x-2 ${tone}`}>
      <span className="mono text-right font-mono text-[11px] whitespace-nowrap">{wait.span}</span>
      <span aria-hidden className="relative grid h-full place-items-center">
        <span className="absolute inset-y-0 left-[8px] w-1.5 bg-panel" />
        <span className="absolute inset-y-0 left-[10px] border-l-2 border-dotted border-dim/50" />
        <span className="relative grid size-4 place-items-center rounded-full bg-panel">
          <Icon className="size-2.5" />
        </span>
      </span>
      <span className="text-xs">{wait.label}</span>
    </li>
  );
}

const OUT: Record<TimelineGroup['outcome']['tone'], string> = {
  done: 'bg-ok-bg text-ok', working: 'bg-masna-bg text-masna', warn: 'bg-you-bg text-you',
  needs: 'bg-you-bg text-you', stuck: 'bg-bad-bg text-bad', idle: 'bg-sunk text-dim',
};

function spanText(g: TimelineGroup, now: number): string {
  const start = new Date(g.startAt);
  const day = start.toDateString() === new Date(now).toDateString() ? '' : `${start.toLocaleDateString([], { month: 'short', day: 'numeric' })}, `;
  if (g.live) return `${day}${clock(g.startAt)} – now`;
  const took = Date.parse(g.endAt) - Date.parse(g.startAt);
  return `${day}${clock(g.startAt)}${took >= 60_000 ? ` – ${clock(g.endAt)} · ${stepDuration(took)}` : ''}`;
}

function Group({ g, open, onToggle, newestFirst, now, history, onWatch }: { g: TimelineGroup; open: boolean; onToggle: () => void; newestFirst: boolean; now: number; history: HistoryStep[]; onWatch?: (run: number) => void }) {
  const items: ReactNode[] = [];
  g.rows.forEach((r, i) => {
    const before = g.rows[i - 1];
    const wait = before ? waitText(before.step.at, r.step.at, r.step, before.step, history) : null;
    if (wait) items.push(<Wait key={`w${i}`} wait={wait} />);
    items.push(<Row key={`${r.step.at}-${i}`} row={r} now={now} history={history} onWatch={onWatch} />);
  });
  if (newestFirst) items.reverse();
  const Chev = open ? ChevronDown : ChevronRight;
  return (
    <section data-round={g.key} className={`overflow-hidden rounded-lg border ${open ? 'border-ink/20' : 'border-line'}`}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className={`grid w-full grid-cols-[14px_minmax(0,1fr)_auto] items-center gap-x-2 px-2.5 py-2 text-left hover:bg-sunk focus-visible:outline-2 focus-visible:outline-main ${open ? 'bg-sunk' : ''}`}
      >
        <Chev aria-hidden className="size-3.5 text-dim" />
        <span className="truncate text-[13px] font-semibold">{g.title}</span>
        <span className={`${CHIP_BASE} ${OUT[g.outcome.tone]}`}>{g.outcome.text}</span>
        <span className="mono col-start-2 col-end-4 text-[11.5px] text-dim">{spanText(g, now)}</span>
        {!open && g.summary && <span className="col-start-2 col-end-4 mt-1 text-[12.5px] text-dim">{g.summary}</span>}
      </button>
      {open && <ol className="relative py-2 pr-2.5 before:absolute before:top-5 before:bottom-5 before:left-[62px] before:border-l-2 before:border-line">{items}</ol>}
    </section>
  );
}

const CARD_TONE = {
  now: ['bg-masna-bg', 'bg-masna', 'text-masna'],
  needs: ['bg-you-bg', 'bg-you', 'text-you'],
  stuck: ['bg-bad-bg', 'bg-bad', 'text-bad'],
} as const;

function Card({ tone, icon: Icon, spin, label, title, children, actions }: { tone: keyof typeof CARD_TONE; icon: LucideIcon; spin?: boolean; label: string; title: string; children: ReactNode; actions?: ReactNode }) {
  const [bg, node, ink] = CARD_TONE[tone];
  return (
    <div role="status" className={`flex items-start gap-2.5 rounded-lg px-3 py-2.5 ${bg}`}>
      <span aria-hidden className={`grid size-[26px] shrink-0 place-items-center rounded-full text-panel ${node}`}>
        <Icon className={`size-4 ${spin ? 'animate-spin motion-reduce:animate-none' : ''}`} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <p className={`text-xs font-medium ${ink}`}>{label}</p>
        <p className="text-[15px] font-semibold">{title}</p>
        <p className="text-xs text-dim">{children}</p>
        {actions && <div className="mt-2.5">{actions}</div>}
      </div>
    </div>
  );
}

/** The card on top: what the task is doing now, what it needs from you, or how it ended. */
function NowCard({ head, current, history, groups, now, live, onWatch }: { head: TimelineHead; current?: HistoryStep; history: HistoryStep[]; groups: TimelineGroup[]; now: number; live?: LiveAgent; onWatch?: (run: number) => void }) {
  const where = groups[groups.length - 1]?.title;
  if (head.finished) {
    const rounds = groups.filter((g) => g.title.startsWith('Round')).length;
    const merged = head.state === 'done';
    return (
      <div className={`flex items-start gap-2.5 rounded-lg px-3 py-2.5 ${merged ? 'bg-ok-bg' : 'bg-sunk'}`}>
        <span aria-hidden className={`grid size-[26px] shrink-0 place-items-center rounded-full text-panel ${merged ? 'bg-ok' : 'bg-faint'}`}>
          {merged ? <GitMerge className="size-4" /> : <X className="size-4" />}
        </span>
        <div className="min-w-0">
          <p className="text-[15px] font-semibold">{head.outcome}</p>
          <p className="text-xs text-dim">
            Took {durationText(head.tookMs)}
            {rounds > 0 && ` · ${rounds} round${rounds === 1 ? '' : 's'}`}
          </p>
        </div>
      </div>
    );
  }
  if (head.state === 'stuck') {
    const at = history.find((s) => s.kind === 'stuck')?.at;
    return (
      <Card tone="stuck" icon={X} label="Stuck · needs you" title={head.stuckReason ? head.stuckReason[0].toUpperCase() + head.stuckReason.slice(1) : 'Stuck'}>
        {at ? `Stuck since ${clock(at)}.` : 'Masna stopped working on it.'}
      </Card>
    );
  }
  if (!current) return null;
  if (current.kind === 'needs') {
    return (
      <Card tone="needs" icon={TriangleAlert} label="Your turn" title={current.stage === 'approve' ? 'Approve the plan' : current.text}>
        Waiting <b className="mono text-ink">{timer(now - Date.parse(current.at))}</b>
      </Card>
    );
  }
  if (head.waitingOn && !history.some((s) => !s.current && s.kind === 'now')) {
    const opened = history.find((s) => !s.current && s.icon === 'pr')?.at;
    return (
      <Card tone={head.waitingOn.you ? 'needs' : 'now'} icon={GitPullRequest} label={[where?.startsWith('Round') ? where.split(' · ')[0] : null, 'PR'].filter(Boolean).join(' · ')} title={head.waitingOn.title}>
        {opened ? `Opened ${clock(opened)} · took ${durationText(head.tookMs)} from the start` : `Running for ${durationText(head.tookMs)}`}
      </Card>
    );
  }
  // The running step: an agent or check when one runs, else the state's own words.
  const run = history.find((s) => !s.current && s.kind === 'now') ?? current;
  const label = run.chip ?? STAGE_TITLES[run.stage];
  const prior = run !== current ? lastDuration(history, run) : undefined;
  const round = where?.startsWith('Round') ? where.split(' · ')[0] : null;
  return (
    <Card
      tone="now" icon={LoaderCircle} spin label={['Now', round, label].filter(Boolean).join(' · ')} title={run.text}
      actions={live && onWatch ? (
        <div className="flex flex-col items-start gap-2">
          <p className="w-full truncate rounded-md border border-line bg-panel px-2.5 py-1.5 text-[13px]">{live.text}</p>
          <button type="button" onClick={() => onWatch(live.runId)} className="inline-flex items-center gap-1.5 rounded-md bg-masna px-3 py-1.5 text-xs font-semibold text-on-accent focus-visible:outline-2 focus-visible:outline-ink">
            <Eye aria-hidden className="size-3.5" />
            Watch the agent
          </button>
        </div>
      ) : undefined}
    >
      {run.waiting ? 'Waiting since' : 'Started'} {clockSec(run.at)} · <b className="mono text-ink">{timer(now - Date.parse(run.at))}</b> so far
      {prior !== undefined && !run.waiting && ` · last time ${stepDuration(prior)}`}
    </Card>
  );
}

function usePref(key: string, initial: string): [string, (v: string) => void] {
  const [v, setV] = useState(initial);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(key);
      if (saved) setV(saved);
    } catch {
      // private mode: the default stays
    }
  }, [key]);
  const set = (x: string) => {
    setV(x);
    try {
      localStorage.setItem(key, x);
    } catch {
      // private mode: lasts for this page only
    }
  };
  return [v, set];
}

/**
 * The task's history in rounds: the request and plan, the first build, then a round for each PR
 * conflict, failing CI or PR comments. The current round is open; older ones fold to one line.
 * A card on top says what is happening now, what the task needs from you, or how it ended; the
 * buttons for that are on the page's action bar.
 */
export function Timeline({ history, now: pageNow, head, upNext = [], live, onWatch, focus, onFocused }: { history: HistoryStep[]; now: number; head: TimelineHead; upNext?: string[]; live?: LiveAgent; onWatch?: (run: number) => void; /** A step picked in the pipeline: its round opens and scrolls into view. `n` changes on every pick. */ focus?: { at: string; n: number }; /** The pick was shown: coming back to the tab must not jump to it again. */ onFocused?: () => void }) {
  // Live timers tick every second; the page itself re-reads the time less often.
  const tick = useNow(head.finished ? 60_000 : 1_000);
  const now = Math.max(pageNow, tick);
  const [order, setOrder] = usePref(ORDER_KEY, 'newest');
  const [detail, setDetail] = usePref(DETAIL_KEY, 'key');
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    const g = timelineGroups(history).find((x) => x.startAt <= focus.at && focus.at <= x.endAt);
    if (g) setToggled((t) => ({ ...t, [g.key]: true }));
    // After the round has opened. A quiet step is not listed under Key steps: its round is shown instead.
    const timer = setTimeout(() => {
      const row = box.current?.querySelector(`[data-at="${focus.at}"]`) ?? (g ? box.current?.querySelector(`[data-round="${g.key}"]`) : null);
      row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      row?.animate([{ background: 'color-mix(in srgb, var(--masna) 18%, transparent)' }, { background: 'transparent' }], { duration: 1600 });
      onFocused?.();
    }, 80);
    return () => clearTimeout(timer);
    // Only a new pick moves the view: the history changes while a task runs.
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  if (history.length === 0) return <p className="text-sm text-dim">Nothing has happened yet.</p>;

  const current = history.find((s) => s.current);
  const groups = timelineGroups(history, { hideQuiet: detail !== 'all' });
  const newestFirst = order !== 'oldest';
  const all = history.filter((s) => !s.current).length;
  const isOpen = (g: TimelineGroup, i: number) => toggled[g.key] ?? (i === groups.length - 1 || g.live);

  const blocks: ReactNode[] = [];
  groups.forEach((g, i) => {
    const prev = groups[i - 1];
    const wait = prev ? waitText(prev.endAt, g.startAt, g.rows[0]?.step, prev.rows[prev.rows.length - 1]?.step, history) : null;
    if (wait) {
      blocks.push(
        <ol key={`gap-${g.key}`}>
          <Wait wait={wait} />
        </ol>,
      );
    }
    blocks.push(
      <Group
        key={g.key}
        g={g}
        open={isOpen(g, i)}
        onToggle={() => setToggled((t) => ({ ...t, [g.key]: !isOpen(g, i) }))}
        newestFirst={newestFirst}
        now={now}
        history={history}
        onWatch={onWatch}
      />,
    );
  });
  if (newestFirst) blocks.reverse();
  const card = <NowCard head={head} current={current} history={history} groups={groups} now={now} live={live} onWatch={onWatch} />;

  const seg = (on: boolean) => `inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs ${on ? 'bg-panel font-medium text-ink ring-1 ring-line-2' : 'text-dim hover:text-ink'}`;
  return (
    <div ref={box} className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <div role="group" aria-label="How much to show" className="inline-flex rounded-md bg-sunk p-0.5">
          <button type="button" aria-pressed={detail !== 'all'} onClick={() => setDetail('key')} className={seg(detail !== 'all')}>
            Key steps
          </button>
          <button type="button" aria-pressed={detail === 'all'} onClick={() => setDetail('all')} className={seg(detail === 'all')}>
            Everything <span className="mono font-normal text-dim">{all}</span>
          </button>
        </div>
        <button
          type="button"
          onClick={() => setOrder(newestFirst ? 'oldest' : 'newest')}
          className="sf-tap inline-flex items-center gap-1.5 rounded px-1.5 py-1 text-xs text-dim hover:text-ink focus-visible:outline-2 focus-visible:outline-main"
        >
          <ArrowUpDown aria-hidden className="size-3" />
          {newestFirst ? 'Newest first' : 'Oldest first'}
        </button>
      </div>
      {newestFirst && card}
      {blocks}
      {!newestFirst && card}
      {!head.finished && upNext.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-dim">
          <span className="mr-0.5 font-semibold">Up next</span>
          {upNext.map((u) => (
            <span key={u} className="rounded-full border border-dashed border-line px-2 py-px">
              {u}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}
