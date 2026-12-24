'use client';

// A task's run as a graph, two ways: Summary is one map with each step's latest result and the
// loops counted; Detailed lists every round with every step, then what is still ahead. What goes
// where is decided in lib/runRounds.ts.

import { ArrowLeftRight, Check, ChevronDown, ChevronRight, Factory, Minus, Repeat, Sparkles, User, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { RunPart } from '@api/types.ts';
import { stepDuration } from '../../lib/timeline';
import type { Stage } from '../../lib/pipeline';
import { CHECK_PARTS, fixTitle, PART_TITLES, type Round, type RunStep, type StepState, type Summary } from '../../lib/runRounds';

const VIEW_KEY = 'masna.task.graph';
const VIEWS = [
  ['summary', 'Summary'],
  ['detailed', 'Detailed'],
] as const;
type View = (typeof VIEWS)[number][0];

/** A step of the run, or one the task's history does not record: the gate and the watch after a merge. */
interface Item extends Omit<RunStep, 'part'> {
  part: RunPart | 'gate' | 'watch';
  title?: string;
  who?: Who;
  note?: string;
}

type Who = 'you' | 'agent' | 'factory';
const WHO: Record<Item['part'], Who> = {
  request: 'you', plan: 'agent', approve: 'you', build: 'agent', conflicts: 'agent', fix: 'agent', tests: 'factory', 'local-ci': 'factory',
  visual: 'factory', review: 'agent', challenge: 'agent', pr: 'factory', gate: 'factory', merge: 'you', watch: 'factory',
};
const WHO_ICON = { you: [User, 'text-amber'], agent: [Sparkles, 'text-violet'], factory: [Factory, 'text-st-working'] } as const;
const TITLE: Record<Item['part'], string> = { ...PART_TITLES, gate: 'Gate', watch: 'Watch main' };

const WORD: Record<StepState, string> = { done: 'done', now: 'now', needs: 'needs you', stuck: 'stuck', todo: 'not yet', warn: 'warning', bad: 'did not pass', skipped: 'skipped' };
const DOT: Record<StepState, string> = {
  done: 'bg-st-done text-on-accent',
  now: 'border-[3px] border-st-working motion-safe:animate-pulse',
  needs: 'bg-amber text-on-accent',
  stuck: 'bg-st-stuck text-on-accent',
  bad: 'bg-st-stuck text-on-accent',
  warn: 'bg-st-needs text-on-accent',
  todo: 'border-[1.5px] border-dashed border-st-idle',
  skipped: 'border-[1.5px] border-dashed border-st-idle text-dim',
};
const FACT: Partial<Record<StepState, string>> = { now: 'text-st-working font-semibold', needs: 'text-st-needs font-semibold', stuck: 'text-st-stuck font-semibold', bad: 'text-st-stuck', warn: 'text-st-needs' };
const FOCUS = 'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-st-working';

function Dot({ state }: { state: StepState }) {
  const Icon = state === 'done' ? Check : state === 'bad' || state === 'stuck' ? X : state === 'warn' || state === 'skipped' ? Minus : null;
  return (
    <span className={`grid size-4 shrink-0 place-items-center rounded-full ${DOT[state]}`}>
      {Icon && <Icon aria-hidden className="size-2.5" strokeWidth={4} />}
      {state === 'needs' && <span aria-hidden className="text-[10px] font-bold">!</span>}
      <span className="sr-only">{WORD[state]}</span>
    </span>
  );
}

/** A step's mark, who does it, its name, what came of it and how long it took. */
function Line({ s }: { s: Item }) {
  const [Icon, tone] = WHO_ICON[s.who ?? WHO[s.part]];
  const off = s.state === 'todo' || s.state === 'skipped';
  return (
    <>
      <Dot state={s.state} />
      <Icon aria-hidden className={`size-3.5 shrink-0 ${tone}`} />
      <span className={`shrink-0 font-medium ${s.state === 'now' ? 'text-st-working' : ''}`}>{s.title ?? TITLE[s.part]}</span>
      <span className={`min-w-0 flex-1 truncate text-right text-xs ${s.note ? 'text-st-needs' : (FACT[s.state] ?? 'text-dim')}`} title={s.note ?? s.fact}>
        {off ? (s.state === 'skipped' ? 'skipped' : s.fact) : (s.note ?? s.fact)}
      </span>
      {s.durationMs !== undefined && (
        <span className="hidden w-12 shrink-0 text-right text-xs text-dim mono @[19rem]:inline" title={s.part === 'approve' ? 'Waited for approval' : 'How long it ran'}>
          {stepDuration(s.durationMs)}
        </span>
      )}
    </>
  );
}

/** A row that opens its step in the timeline, when there is something there to open. */
function Row({ s, onOpen, className }: { s: Item; onOpen(at: string): void; className: string }) {
  const cls = `flex w-full items-center gap-2 text-left text-[13px] ${className} ${s.state === 'todo' || s.state === 'skipped' ? 'opacity-60' : ''}`;
  if (!s.at) return <div className={cls}><Line s={s} /></div>;
  return (
    <button type="button" onClick={() => onOpen(s.at!)} title="Show in the timeline" className={`${cls} hover:bg-raise ${FOCUS}`}>
      <Line s={s} />
    </button>
  );
}

/** One step in its own box. */
function Box({ s, onOpen, className = '' }: { s: Item; onOpen(at: string): void; className?: string }) {
  const tone = s.state === 'now' ? 'border-st-working ring-2 ring-st-working/20' : s.state === 'needs' ? 'border-amber bg-amber/10' : s.state === 'stuck' ? 'border-st-stuck' : s.state === 'todo' || s.state === 'skipped' ? 'border-dashed border-line' : 'border-line';
  return (
    <div className={`overflow-hidden rounded-lg border bg-panel ${tone} ${className}`}>
      <Row s={s} onOpen={onOpen} className="h-[34px] px-2.5" />
    </div>
  );
}

const Join = () => <span aria-hidden className="ml-4 block h-2.5 w-0.5 bg-st-idle/50" />;

/** Boxes one under the other, joined. */
function Chain({ items }: { items: ReactNode[] }) {
  return items.filter(Boolean).map((item, i) => (
    <div key={i} className="flex flex-col">
      {i > 0 && <Join />}
      {item}
    </div>
  ));
}

const LOOP_PART = { fix: 'fix', conflict: 'conflicts', ci: 'fix', comments: 'fix' } as const;

/** The step a loop runs, beside the step it goes back to. */
function Loop({ loop, onOpen }: { loop: Summary['loops'][number]; onOpen(at: string): void }) {
  const title = loop.kind === 'conflict' ? PART_TITLES.conflicts : fixTitle(loop.kind);
  return (
    <Box
      s={{ part: LOOP_PART[loop.kind], title, state: loop.live ? 'now' : 'done', fact: loop.count > 1 ? `×${loop.count}` : '', at: loop.at }}
      onOpen={onOpen}
      className={loop.live ? '' : '!border-st-working/60'}
    />
  );
}

/** A step or box with the loops it feeds beside it, or under it when the column is narrow. */
function WithLoops({ children, loops, onOpen, main, side }: { children: ReactNode; loops: Summary['loops']; onOpen(at: string): void; main: string; side: string }) {
  if (!loops.length) return <>{children}</>;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <div className={main}>{children}</div>
      <ArrowLeftRight aria-label="goes back and forth with" role="img" className="size-4 shrink-0 text-st-working" />
      <div className={`flex flex-col gap-1.5 ${side}`}>
        {loops.map((l) => (
          <Loop key={l.kind} loop={l} onOpen={onOpen} />
        ))}
      </div>
    </div>
  );
}

function SummaryView({ summary, tail, live, onOpen }: { summary: Summary; tail: Item[]; live?: ReactNode; onOpen(at: string): void }) {
  const { main, checks, checkRounds, loops, pr } = summary;
  const running = checks.some((c) => c.state === 'now') || loops.some((l) => l.live);
  const badge = checkRounds > 1 ? (running ? `round ${checkRounds}` : `ran ${checkRounds} times`) : null;
  const fixing = loops.filter((l) => l.kind === 'fix');
  const box = checks.length > 0 && (
    <div className={`overflow-hidden rounded-lg border bg-panel ${running ? 'border-st-working ring-2 ring-st-working/20' : 'border-line'}`} role="group" aria-label="Checks">
      <p className="flex items-center justify-between px-2.5 py-1.5 text-xs font-semibold text-dim">
        Checks
        {badge && (
          <span className="inline-flex items-center gap-1 rounded-full border border-st-working px-2 text-[11px] text-st-working">
            <Repeat aria-hidden className="size-3" />
            {badge}
          </span>
        )}
      </p>
      {checks.map((c) => (
        // Beside the Fix step there is no room for times: Detailed and the timeline have them.
        <Row key={c.part} s={fixing.length ? { ...c, durationMs: undefined } : c} onOpen={onOpen} className="h-7 border-t border-line px-2.5" />
      ))}
    </div>
  );
  const checking = running || main.every((m) => m.state !== 'now');
  return (
    <div className="flex flex-col">
      <Chain
        items={[
          ...main.map((s) => <Box key={s.part} s={s} onOpen={onOpen} />),
          box && (
            <WithLoops loops={fixing} onOpen={onOpen} main="min-w-[min(16rem,100%)] flex-[3]" side="min-w-32 flex-1">
              {box}
            </WithLoops>
          ),
          live && checking ? live : null,
          <WithLoops key="pr" loops={loops.filter((l) => l.kind !== 'fix')} onOpen={onOpen} main="min-w-40 flex-1" side="min-w-[min(13rem,100%)] flex-1">
            <Box s={pr} onOpen={onOpen} />
          </WithLoops>,
          ...tail.map((s) => <Box key={s.part} s={s} onOpen={onOpen} />),
        ]}
      />
      {live && !checking && <div className="mt-2.5">{live}</div>}
    </div>
  );
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** The round's steps, with a fix named for what started the round. */
const roundItems = (r: Round): Item[] => r.steps.map((s) => (s.part === 'fix' ? { ...s, title: fixTitle(r.kind) } : s));

function RoundBox({ round, n, open, onToggle, live, onOpen }: { round: Round; n: number; open: boolean; onToggle(): void; live?: ReactNode; onOpen(at: string): void }) {
  const Chevron = open ? ChevronDown : ChevronRight;
  const checks = round.steps.filter((s) => CHECK_PARTS.includes(s.part));
  const missed = checks.filter((s) => s.state === 'bad' || s.state === 'warn').length;
  const passed = checks.filter((s) => s.state === 'done').length;
  const summary = [passed && `${passed} of ${checks.length} checks passed`, missed && `${missed} did not`, round.steps.some((s) => s.part === 'pr') && 'PR updated'].filter(Boolean).join(', ');
  return (
    <section className={`rounded-xl border p-2 ${round.live ? 'border-st-working' : 'border-dashed border-st-idle/70'}`}>
      <button type="button" onClick={onToggle} aria-expanded={open} className={`flex w-full items-center gap-2 rounded px-0.5 text-left text-[13px] ${FOCUS}`}>
        <span className="rounded bg-raise px-1.5 text-[11px] font-bold">{n}</span>
        <span className="min-w-0 flex-1 truncate font-semibold">{round.title}</span>
        <span className="text-xs text-dim">{round.live ? 'now' : clock(round.startAt)}</span>
        <Chevron aria-hidden className="size-3.5 text-dim" />
      </button>
      {open ? (
        <div className="mt-2 overflow-hidden rounded-lg border border-line bg-panel">
          {roundItems(round).map((s, i) => (
            <Row key={s.part} s={s} onOpen={onOpen} className={`h-7 px-2.5 ${i ? 'border-t border-line' : ''}`} />
          ))}
        </div>
      ) : (
        <p className="mt-1 px-0.5 text-xs text-dim">{summary}</p>
      )}
      {live && <div className="mt-2">{live}</div>}
    </section>
  );
}

function DetailedView({ rounds, tail, finished, live, onOpen }: { rounds: Round[]; tail: Item[]; finished: boolean; live?: ReactNode; onOpen(at: string): void }) {
  const [toggled, setToggled] = useState<Record<number, boolean>>({});
  // A long run keeps the first round and the latest open.
  const isOpen = (i: number) => toggled[i] ?? (rounds.length <= 3 || i === 0 || i === rounds.length - 1);
  return (
    <div className="flex flex-col">
      {rounds.map((r, i) => (
        <div key={`${r.startAt}-${i}`} className="flex flex-col">
          {r.back && (
            <p className="flex items-center gap-2 px-2.5 py-1.5 text-[13px] font-semibold text-st-working">
              <Repeat aria-hidden className="size-4 shrink-0" />
              <span className="min-w-0 flex-1">{r.back}</span>
              {r.wait && <span className="text-xs font-normal text-dim">{r.wait}</span>}
            </p>
          )}
          <RoundBox round={r} n={i + 1} open={isOpen(i)} onToggle={() => setToggled((t) => ({ ...t, [i]: !isOpen(i) }))} live={i === rounds.length - 1 ? live : undefined} onOpen={onOpen} />
        </div>
      ))}
      {finished ? (
        <>
          <Join />
          <Chain items={tail.map((s) => <Box key={s.part} s={s} onOpen={onOpen} />)} />
        </>
      ) : (
        tail.length > 0 && (
          <section className="mt-2.5 rounded-xl border border-dashed border-st-idle/70 p-2">
            <p className="px-0.5 text-[13px] font-semibold">Still ahead</p>
            <div className="mt-2 overflow-hidden rounded-lg border border-line">
              {tail.map((s, i) => (
                <Row key={s.part} s={s} onOpen={onOpen} className={`h-7 px-2.5 ${i ? 'border-t border-line' : ''}`} />
              ))}
            </div>
          </section>
        )
      )}
    </div>
  );
}

/** A merge or watch step as the page's stages have it. */
function fromStage(stages: Stage[], id: 'merge' | 'watch'): Item {
  const s = stages.find((x) => x.id === id);
  const state: StepState = s?.state ?? 'todo';
  const fact = id === 'merge' && state === 'done' && s?.fact ? `by ${s.fact === 'factory' ? 'the factory' : s.fact}` : state === 'todo' ? '' : (s?.fact ?? '');
  return { part: id, state, fact, ...(id === 'merge' && s?.fact === 'factory' ? { who: 'factory' as const } : {}) };
}

export function RunGraph({ stages, rounds, summary, gate, live, onOpen }: {
  stages: Stage[];
  rounds: Round[];
  summary: Summary;
  gate: { state: StepState; fact: string };
  /** What the running agent is doing now, and the button to watch it. */
  live?: ReactNode;
  onOpen(at: string): void;
}) {
  const [view, setView] = useState<View>('summary');
  useEffect(() => {
    try {
      const saved = VIEWS.find(([id]) => id === localStorage.getItem(VIEW_KEY));
      if (saved) setView(saved[0]);
    } catch {
      /* storage blocked: Summary */
    }
  }, []);
  const show = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* storage blocked: this page only */
    }
  };
  const merge = fromStage(stages, 'merge');
  // A task that ended without a merge has no watch to speak of.
  const tail: Item[] = [{ part: 'gate', ...gate }, merge, fromStage(stages, 'watch')];
  const finished = merge.state === 'done' || merge.state === 'skipped';
  // While the PR waits, it is the step the task is on.
  const prStage = stages.find((s) => s.id === 'pr');
  const pr = prStage && (prStage.state === 'now' || prStage.state === 'needs') && !rounds.some((r) => r.live) ? { ...summary.pr, state: prStage.state } : summary.pr;
  const ahead = !finished && !rounds.some((r) => r.steps.some((s) => s.part === 'pr')) ? [pr, ...tail] : tail;
  return (
    <div className="@container mx-auto flex w-full max-w-md flex-col gap-3" aria-label="Workflow run" role="group">
      <div role="group" aria-label="How much to show" className="flex self-start rounded-md border border-line bg-raise p-0.5">
        {VIEWS.map(([id, name]) => (
          <button key={id} type="button" aria-pressed={view === id} onClick={() => show(id)} className={`h-7 rounded px-3 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-st-working ${view === id ? 'bg-panel text-ink shadow-sm' : 'text-dim hover:text-ink'}`}>
            {name}
          </button>
        ))}
      </div>
      {view === 'summary' ? (
        <SummaryView summary={{ ...summary, pr }} tail={tail} live={live} onOpen={onOpen} />
      ) : (
        <DetailedView rounds={rounds} tail={ahead} finished={finished} live={live} onOpen={onOpen} />
      )}
    </div>
  );
}
