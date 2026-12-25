// The task timeline as the Timeline tab draws it: the recorded steps cut into rounds (the request and
// plan, the first build, then one round per PR conflict, failing CI or PR comments), each with its
// time span, result and a one-line summary, plus the waits between them. Pure, so it is tested alone.

import type { HistoryStep } from '@api/types.ts';
import { durationText } from './format.ts';
import type { Tone } from './projects.ts';

export interface TimelineRow {
  step: HistoryStep;
  /** Earlier steps with the same words (the same failure again), folded into this one. */
  repeats: string[];
}

export interface TimelineGroup {
  key: string;
  title: string;
  /** Oldest first. */
  rows: TimelineRow[];
  startAt: string;
  endAt: string;
  outcome: { text: string; tone: Tone | 'warn' };
  /** What happened, in one line, for when the group is folded. */
  summary: string;
  /** Something is running, waiting or stuck in it. */
  live: boolean;
}

const ROUND_WORDS: Record<NonNullable<HistoryStep['starts']>, string> = {
  build: 'First build',
  conflict: 'PR conflicted',
  ci: 'CI failed on GitHub',
  comments: 'Comments on the PR',
};

const ms = (iso: string) => Date.parse(iso);

/** A step's words with "in 43s" dropped, for summaries. */
const short = (text: string) => text.replace(/ in \d+(?:h \d+m|m|s)$/, '').replace(/\.$/, '');

/** Runs of the same failure (same words and note) fold into the newest of them. */
function fold(steps: HistoryStep[]): TimelineRow[] {
  const rows: TimelineRow[] = [];
  for (const step of steps) {
    const repeatable = step.kind !== 'done' && step.kind !== 'now' && step.kind !== 'needs';
    const same = repeatable ? rows.findIndex((r) => r.step.text === step.text && r.step.note === step.note && r.step.kind === step.kind) : -1;
    if (same >= 0) {
      const [old] = rows.splice(same, 1);
      rows.push({ step, repeats: [...old.repeats, old.step.at] });
    } else {
      rows.push({ step, repeats: [] });
    }
  }
  return rows;
}

function outcomeOf(steps: HistoryStep[]): TimelineGroup['outcome'] {
  const newest = steps[steps.length - 1];
  if (steps.some((s) => s.kind === 'now')) return { text: 'Running', tone: 'working' };
  if (steps.some((s) => s.kind === 'needs')) return { text: 'Waiting for you', tone: 'warn' };
  if (newest.kind === 'stuck') return { text: 'Stuck', tone: 'stuck' };
  if (newest.text === 'Cancelled') return { text: 'Cancelled', tone: 'idle' };
  const warnings = steps.filter((s) => s.icon === 'warn' && (s.stage === 'local-ci' || s.text.startsWith('Visual check'))).length;
  const withWarn = (o: TimelineGroup['outcome']): TimelineGroup['outcome'] =>
    warnings ? { text: `${o.text}, ${warnings} warning${warnings === 1 ? '' : 's'}`, tone: 'warn' } : o;
  if (newest.icon === 'merge') return { text: 'Merged', tone: 'done' };
  if (newest.text === 'Marked done') return { text: 'Marked done', tone: 'done' };
  const pr = [...steps].reverse().find((s) => s.icon === 'pr');
  if (pr) return withWarn({ text: pr.text.endsWith('updated') ? 'PR updated' : 'PR opened', tone: 'done' });
  const approved = [...steps].reverse().find((s) => s.text === 'Plan approved');
  if (approved) return { text: approved.actor === 'You' ? 'Approved by you' : 'Approved', tone: 'done' };
  return withWarn({ text: short(newest.text), tone: newest.kind === 'done' ? 'done' : 'idle' });
}

function summaryOf(steps: HistoryStep[]): string {
  const said: string[] = [];
  for (const s of steps) {
    if (s.quiet || s.replaced) continue;
    const line = short(s.text);
    if (!said.includes(line)) said.push(line);
  }
  const shown = said.slice(-6);
  return shown.join('. ') + (shown.length ? '.' : '');
}

/** The task's steps (newest first, as the API sends them) as rounds, oldest first. The step on top that says where the task is now is left out. */
export function timelineGroups(history: HistoryStep[], { hideQuiet = false } = {}): TimelineGroup[] {
  const steps = history.filter((s) => !s.current).reverse();
  const cut: { title: string; steps: HistoryStep[] }[] = [];
  let round = 0;
  let last: HistoryStep['starts'] | undefined;
  for (const s of steps) {
    if (s.starts && !(s.starts === 'build' && round > 0 && last === 'build')) {
      round += 1;
      const word = s.starts === 'conflict' && last === 'conflict' ? 'PR conflicted again' : s.starts === 'build' && round > 1 ? 'Built again' : ROUND_WORDS[s.starts];
      cut.push({ title: `Round ${round} · ${word}`, steps: [s] });
      last = s.starts;
      continue;
    }
    if (!cut.length) cut.push({ title: s.text.startsWith('Your PR') ? 'Request' : 'Request and plan', steps: [] });
    cut[cut.length - 1].steps.push(s);
  }
  // Routine steps hide after the cut, so a round still starts where its (quiet) first step was.
  const waiting = history.find((s) => s.current && s.kind === 'needs');
  const groups = cut.map((g, i) => ({
    key: `${i}-${g.title}`,
    title: g.title,
    rows: fold(hideQuiet ? g.steps.filter((s) => !s.quiet) : g.steps),
    startAt: g.steps[0].at,
    endAt: g.steps[g.steps.length - 1].at,
    outcome: outcomeOf(g.steps),
    summary: summaryOf(g.steps),
    live: g.steps.some((s) => s.kind === 'now' || s.kind === 'needs' || s.kind === 'stuck'),
  }));
  // The task waits for you (the plan): the round it waits in says so.
  const lastGroup = groups[groups.length - 1];
  if (waiting && lastGroup) Object.assign(lastGroup, { outcome: { text: 'Waiting for you', tone: 'warn' }, live: true });
  return groups;
}

/** How much of the time between two moments some step was running. A finished step's `at` is when it ended. */
function busy(from: number, to: number, steps: HistoryStep[]): number {
  const spans = steps
    .filter((s) => !s.current && s.durationMs)
    .map((s) => [Math.max(from, ms(s.at) - s.durationMs!), Math.min(to, ms(s.at))])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let total = 0;
  let covered = from;
  for (const [a, b] of spans) {
    total += Math.max(0, b - Math.max(a, covered));
    covered = Math.max(covered, b);
  }
  return total;
}

/** Time between two steps in which none ran: how long, what it was, and whether it was you. */
export interface TimelineWait {
  span: string;
  label: string;
  on: 'you' | 'pr' | 'idle' | 'unknown';
}

/**
 * A wait worth showing between two steps or rounds: a minute or more with nothing running. `steps` is
 * the whole history, so a step's own run time (and that of steps folded or hidden) is not counted.
 */
export function waitText(fromIso: string, toIso: string, next?: HistoryStep, before?: HistoryStep, steps: HistoryStep[] = next ? [next] : []): TimelineWait | null {
  const gap = ms(toIso) - ms(fromIso) - busy(ms(fromIso), ms(toIso), steps);
  if (!(gap >= 60_000)) return null;
  const span = durationText(gap).replace(/m$/, ' min');
  if (next?.icon === 'person' && next.actor === 'You') return { span, label: 'Waiting for you', on: 'you' };
  if (before?.icon === 'pr') return { span, label: 'Waiting on the PR', on: 'pr' };
  // A run that was cut off says when it started, not how long it ran, so the time is not claimed to be idle.
  if (before?.fact === 'stopped') {
    const what = before.actor && before.actor !== 'Factory' ? 'agent' : 'check';
    return { span, label: `Not recorded, the ${what} was cut off`, on: 'unknown' };
  }
  return { span, label: 'Nothing running', on: 'idle' };
}

/** The most recent finished step like this one (same label), for "last time it took". */
export function lastDuration(history: HistoryStep[], like: HistoryStep): number | undefined {
  const label = like.chip ?? like.stage;
  return history.find((s) => !s.current && s.kind !== 'now' && (s.chip ?? s.stage) === label && s.durationMs !== undefined)?.durationMs;
}

/** "0:21", "4:05", "1:02:09": a live timer. */
export function timer(msSpan: number): string {
  const s = Math.max(0, Math.floor(msSpan / 1000));
  const pad = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  return h ? `${h}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

/** "43s", "1m 41s", "2h 5m": how long a step took. */
export function stepDuration(msSpan: number): string {
  const s = Math.round(msSpan / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m${s % 60 ? ` ${s % 60}s` : ''}`;
  return durationText(msSpan);
}
