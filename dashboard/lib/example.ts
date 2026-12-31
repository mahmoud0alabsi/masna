// The example project a new user can walk through: the pure half. The answers are recorded from a
// real engine when the dashboard is built (site/demo/record.ts, the website's example), and
// lib/exampleMode.ts plays them back in the browser, so nothing in it reaches this computer's Masna.

import type { Route } from './route.ts';

export const EXAMPLE_PROJECT = 'budget-app';

export interface Recording {
  now: number;
  /** Every different answer once. */
  bodies: string[];
  /** For each API path, which answer it gives in each state; one number when it is always the same. */
  answers: Record<string, number | (number | null)[]>;
}

/** What the visitor did with tasks 5, 6 and 7: 0 nothing, then the choices in record.ts's order. */
export type Did = [number, number, number];

export function answerFor(r: Recording, path: string, did: Did): string | null {
  const known = r.answers[path] ?? r.answers[path.split('?')[0]!];
  const body = Array.isArray(known) ? known[did[0] * 9 + did[1] * 3 + did[2]] : known;
  return body == null ? null : (r.bodies[body] ?? null);
}

const ACTIONS: [RegExp, [number, number]][] = [
  [/^projects\/budget-app\/prs\/42\/merge$/, [0, 1]],
  [/^projects\/budget-app\/prs\/44\/merge$/, [1, 1]],
  [/^tasks\/5\/(send-back|findings\/fix)$/, [0, 2]],
  [/^tasks\/6\/(send-back|findings\/fix)$/, [1, 2]],
  [/^tasks\/7\/approve$/, [2, 1]],
  [/^tasks\/7\/revise$/, [2, 2]],
];

/** Which waiting task a POST changes, and to which choice. Null: the button does nothing here. */
export const actionFor = (path: string): [number, number] | null => ACTIONS.find(([p]) => p.test(path))?.[1] ?? null;

/** The recording is as old as the build: its times move up to now, so "2 min ago" stays true. */
export function shiftTimes(text: string, ms: number): string {
  const days = Math.round(ms / 86_400_000) * 86_400_000;
  return text.replace(/"(\d{4}-\d{2}-\d{2})(T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)?"/g, (_, date: string, time?: string) => {
    const moved = new Date(Date.parse(`${date}${time ?? ''}`) + (time ? ms : days)).toISOString();
    return `"${time ? moved : moved.slice(0, 10)}"`;
  });
}

/** The pages a first launch can land on: `/` sends a first run to setup, or to one project's Inbox. */
export const welcomeRoute = (route: Route | null): boolean =>
  route?.kind === 'home' || route?.kind === 'getStarted' || (route?.kind === 'project' && route.tab === 'inbox');

/** `hasWork`: a task or a judged pull request exists, so this person already knows Masna. */
export const showsWelcome = (i: { seen: boolean; hasWork: boolean }): boolean => !i.seen && !i.hasWork;

/** Setup is about this computer, and another project is a real one: both end the example. */
export const leavesExample = (route: Route): boolean =>
  route.kind === 'getStarted' || ('project' in route && route.project !== undefined && route.project !== EXAMPLE_PROJECT);

export interface Stop {
  path: string;
  /** What the stop points at; the card waits in the corner while it is not on the page. */
  target: string;
  title: string;
  text: string;
}

const task = (n: number) => `/p/${EXAMPLE_PROJECT}/tasks/${n}`;

export const STOPS: Stop[] = [
  { path: `/p/${EXAMPLE_PROJECT}/inbox`, target: 'section[aria-labelledby="inbox-needs"] li', title: 'A plan waits for you', text: 'Your Inbox holds only what needs you. Agents write a plan and stop: nothing is built until you approve it.' },
  { path: task(8), target: '[data-tour="pipeline"]', title: 'Agents at work', text: 'Every task goes through these steps. The top row is yours, the middle one the agents’, the bottom one Masna’s.' },
  { path: task(6), target: '[data-tour="what-to-read"]', title: 'What to read', text: 'Another agent reviews the change. Masna shows which lines to read and which you can skim.' },
  { path: task(6), target: '[data-tour="why"]', title: 'Why it needs you', text: 'A file in your repo sets the risk. An agent can raise it, never lower it.' },
  { path: task(6), target: '[data-tour="approve"]', title: 'You have the last word', text: 'Approve and merge, or send it back with a note. Try it: nothing here is real.' },
];

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const GAP = 12;
const EDGE = 16;

/** Below, above, right or left of the target, the first that fits; else the bottom right corner. */
export function placeCard(target: Box | null, card: { width: number; height: number }, view: { width: number; height: number }): { left: number; top: number } {
  const maxLeft = view.width - card.width - EDGE;
  const maxTop = view.height - card.height - EDGE;
  const corner = { left: Math.max(0, maxLeft), top: Math.max(0, maxTop) };
  if (!target) return corner;
  const x = Math.min(Math.max(target.left, EDGE), Math.max(EDGE, maxLeft));
  const y = Math.min(Math.max(target.top, EDGE), Math.max(EDGE, maxTop));
  const below = target.top + target.height + GAP;
  const above = target.top - card.height - GAP;
  const right = target.left + target.width + GAP;
  const left = target.left - card.width - GAP;
  if (below <= maxTop) return { left: x, top: below };
  if (above >= EDGE) return { left: x, top: above };
  if (right <= maxLeft) return { left: right, top: y };
  if (left >= EDGE) return { left, top: y };
  return corner;
}
