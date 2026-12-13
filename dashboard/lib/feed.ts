import type { FeedEntry, Signal } from '@api/types.ts';
import { eventLabel } from './events.ts';

export interface FeedItem {
  key: string;
  ts: string;
  text: string;
  signal: Signal;
  prs: number[];
  task?: number;
  count: number;
}

/** The sentence with its PR number and risk word taken out, so repeats can be spotted. */
const shape = (e: FeedEntry) => e.text.replace(/#\d+/g, '#N').replace(/\((low|medium|high) risk\)/i, '(risk)');

function listPrs(prs: number[]): string {
  const shown = prs.slice(0, 3).map((n) => `#${n}`);
  return prs.length > 3 ? `${shown.join(', ')}, …` : shown.join(', ');
}

/**
 * Folds repeats into one line: events of the same type and wording, each about a PR, within
 * `windowMs` of the group's newest event. Input and output are newest first; a lone event keeps its text.
 */
export function groupFeed(events: FeedEntry[], windowMs: number): FeedItem[] {
  const groups: { first: FeedEntry; all: FeedEntry[] }[] = [];
  for (const e of events) {
    const g = groups[groups.length - 1];
    const joins =
      g &&
      e.pr !== undefined &&
      g.first.pr !== undefined &&
      e.type === g.first.type &&
      shape(e) === shape(g.first) &&
      Date.parse(g.first.ts) - Date.parse(e.ts) <= windowMs;
    if (joins) g.all.push(e);
    else groups.push({ first: e, all: [e] });
  }
  return groups.map(({ first, all }) => {
    const prs = all.map((e) => e.pr).filter((n): n is number => n !== undefined);
    if (all.length === 1) return { key: String(first.seq), ts: first.ts, text: first.text, signal: first.signal, prs, task: first.task, count: 1 };
    const text = first.type === 'gate.decision' && /needs human/i.test(first.text) ? `${prs.length} PRs need a person (${listPrs(prs)})` : `${eventLabel(first.type)} for ${prs.length} PRs (${listPrs(prs)})`;
    return { key: String(first.seq), ts: first.ts, text, signal: first.signal, prs, count: all.length };
  });
}
