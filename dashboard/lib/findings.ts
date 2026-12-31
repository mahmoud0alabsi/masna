// What the reviewer and the challenger found, as the Review tab lists it: each finding with a
// severity word, one sentence, who raised it and who agreed, split into what is worth a look and
// what is settled: minor and talked down by the challenger, or set aside by the person ("Not a
// problem"). Also which of the two actions a finding offers. Pure, so each rule is tested alone.

import type { TaskDetail } from '@api/types.ts';

type Finding = TaskDetail['task']['findings'][number];

export interface FindingRow {
  severity: 'Blocking' | 'Minor';
  /** 1 (nitpick) to 5 (critical), when the reviewer gave one. */
  priority?: number;
  /** The finding in one sentence. */
  title: string;
  /** Whatever the reviewer wrote after that sentence. */
  rest: string;
  /** What goes wrong and what to change, when the reviewer gave them apart; \`rest\` is then empty. */
  problem?: string;
  fix?: string;
  /** Who raised it and who agreed: "Reviewer and challenger agree." */
  who: string;
  /** The challenger's reason, when it disagreed or rated it lower. */
  challenge?: string;
  /** "src/lib/accounts.ts:14-38" */
  where?: string;
  file?: string;
  lines?: [number, number];
  evidence?: string;
  /** What names this finding in a request to the engine. */
  key?: string;
  /** The person said it is not a problem. */
  dismissed?: boolean;
}

export interface FindingList {
  /** Still standing: blocking, or not talked down by the challenger. */
  look: FindingRow[];
  /** Minor and rated lower by the challenger, or set aside by the person. */
  settled: FindingRow[];
  /** "19 minor and settled, 1 dismissed by you": the line the settled ones fold under. */
  settledLabel: string;
  /** "2 worth a look, 19 minor and settled" */
  count: string;
}

/** The first sentence of a finding, and whatever follows it. */
function sentences(s: string): [string, string] {
  const text = s.trim().replace(/\s*\n\s*/g, ' ');
  const m = /^(.+?[.!?])\s+(\S.*)$/.exec(text);
  return m ? [m[1], m[2]] : [text, ''];
}

/** Who raised a finding: a person on the PR, a CI check, a specialist reviewer, or the reviewer. */
function raisedBy(f: Finding): string {
  if (f.author) return `@${f.author} on the pull request`;
  if (f.ci) return `CI check ${f.ci}`;
  if (f.debate === 'added') return 'Challenger';
  return !f.foundBy || f.foundBy === 'General' ? 'Reviewer' : `${f.foundBy} reviewer`;
}

function who(f: Finding): string {
  const by = raisedBy(f);
  if (f.debate === 'agreed') return by === 'Reviewer' ? 'Reviewer and challenger agree.' : `${by}. Challenger agrees.`;
  if (f.debate === 'contested') return `${by}. The challenger disagrees.`;
  if (f.debate === 'downgraded') return `${by}. The challenger rated it lower.`;
  if (f.debate === 'added') return 'Raised by the challenger.';
  return `${by}.`;
}

function row(f: Finding): FindingRow {
  const [title, rest] = f.problem ? [f.title ?? sentences(f.problem)[0], ''] : sentences(f.message);
  const where = f.file ? `${f.file}${f.lines ? `:${f.lines[0]}${f.lines[1] !== f.lines[0] ? `-${f.lines[1]}` : ''}` : ''}` : undefined;
  return {
    severity: f.severity === 'blocking' ? 'Blocking' : 'Minor',
    ...(f.priority ? { priority: f.priority } : {}),
    title,
    rest,
    ...(f.problem ? { problem: f.problem } : {}),
    ...(f.fix ? { fix: f.fix } : {}),
    who: who(f),
    ...(f.challenge ? { challenge: f.challenge } : {}),
    ...(where ? { where, file: f.file } : {}),
    ...(f.lines ? { lines: f.lines } : {}),
    ...(f.evidence ? { evidence: f.evidence } : {}),
    ...(f.key ? { key: f.key } : {}),
    ...(f.dismissed ? { dismissed: true } : {}),
  };
}

/** The badge on a finding: "P4 · Blocking". */
export const severityLabel = (f: Pick<FindingRow, 'severity' | 'priority'>): string => (f.priority ? `P${f.priority} · ${f.severity}` : f.severity);

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Blocking first, then by priority; the order the reviewer gave is kept among equals. */
export function findingList(findings: Finding[]): FindingList {
  const sorted = [...findings].sort((a, b) => Number(b.severity === 'blocking') - Number(a.severity === 'blocking') || (b.priority ?? 0) - (a.priority ?? 0));
  const look = sorted.filter(standing).map(row);
  const settled = sorted.filter((f) => !standing(f)).map(row);
  const dismissed = settled.filter((f) => f.dismissed).length;
  const minor = settled.length - dismissed;
  const settledLabel = [minor ? `${minor} minor and settled` : '', dismissed ? `${dismissed} dismissed by you` : ''].filter(Boolean).join(', ');
  const parts = [look.length ? `${look.length} worth a look` : '', settledLabel].filter(Boolean);
  return { look, settled, settledLabel, count: parts.join(', ') || 'Nothing found' };
}

export interface ViewRow extends FindingRow {
  /** "Being fixed", "Open", "Fixed in round 2", "Raised in round 2". */
  status?: string;
}

export interface FindingView {
  /** What is still to do, in the order it is shown. One list has one section with no title. */
  sections: { title: string; rows: ViewRow[] }[];
  /** Fixed, set aside, or minor and talked down: closed until asked for. */
  folded: ViewRow[];
  foldedLabel: string;
  /** Being fixed or still open. */
  worth: number;
  /** "2 worth a look, 1 fixed" */
  count: string;
}

export type FindingLayout = 'sections' | 'list';

/** Highest priority first; one the reviewer gave no number ranks by whether it blocks. */
const rank = (f: Pick<FindingRow, 'priority' | 'severity'>) => (f.priority ?? (f.severity === 'Blocking' ? 5 : 0)) * 2 + Number(f.severity === 'Blocking');

/**
 * Every finding of a task as the Review tab shows it, also while a fix runs: what is being fixed,
 * what is still open, and the rest folded. `rounds` adds what earlier review rounds raised.
 */
export function findingView(current: Finding[], rounds: TaskDetail['findingRounds'], state: string, layout: FindingLayout = 'sections'): FindingView {
  const raised = new Map((rounds ?? []).flatMap((r) => r.findings.map((f) => [f.key, r.n] as const)));
  const asked = current.some((f) => f.askedBy);
  // The same rule the fix step picks its work by: what the person asked for, else what blocks.
  const beingFixed = (f: Finding) => state === 'fixing' && !f.dismissed && (asked ? Boolean(f.askedBy) : f.severity === 'blocking' || Boolean(f.author));

  const fixing: ViewRow[] = [];
  const open: ViewRow[] = [];
  const fixed: ViewRow[] = [];
  const aside: ViewRow[] = [];
  const settled: ViewRow[] = [];
  const later = (key: string | undefined) => {
    const n = raised.get(key ?? '') ?? 1;
    return n > 1 ? { status: `Raised in round ${n}` } : {};
  };
  for (const f of current) {
    if (f.dismissed) aside.push(row(f));
    else if (beingFixed(f)) fixing.push({ ...row(f), status: 'Being fixed' });
    else if (standing(f)) open.push({ ...row(f), ...later(f.key) });
    else settled.push(row(f));
  }
  const live = new Set(current.map((f) => f.key));
  for (const r of rounds ?? []) {
    for (const f of r.findings) {
      if (f.status === 'fixed') fixed.push({ ...row(f), key: undefined, status: `${f.check ? "Cleared by Masna's check" : 'Fixed'} in round ${f.closed}` });
      else if (live.has(f.key)) continue;
      // One the task no longer carries can be brought back, but there is nothing to send to an agent.
      else if (f.status === 'dismissed') aside.push({ ...row(f), dismissed: true });
      else open.push({ ...row(f), key: undefined, ...(r.n > 1 ? { status: `Raised in round ${r.n}` } : {}) });
    }
  }

  const sorted = (rows: ViewRow[]) => rows.sort((a, b) => rank(b) - rank(a));
  const todo =
    layout === 'list'
      ? [{ title: '', rows: sorted([...fixing, ...open.map((r) => (fixing.length ? { ...r, status: 'Open' } : r))]) }]
      : [{ title: 'Being fixed now', rows: sorted(fixing) }, { title: 'Still open', rows: sorted(open) }];
  const folded = [...fixed, ...aside, ...settled];
  const foldedLabel = [fixed.length ? `${fixed.length} fixed` : '', aside.length ? `${aside.length} set aside` : '', settled.length ? `${settled.length} minor and settled` : ''].filter(Boolean).join(', ');
  const worth = fixing.length + open.length;
  return {
    sections: todo.filter((s) => s.rows.length),
    folded,
    foldedLabel,
    worth,
    count: [worth ? `${worth} worth a look` : '', foldedLabel].filter(Boolean).join(', ') || 'Nothing found',
  };
}

/** A finding still asks for a look: blocking, or not talked down by the challenger, and not set aside by the person. */
export function standing(f: Pick<Finding, 'severity' | 'debate' | 'dismissed'>): boolean {
  return !f.dismissed && (f.severity === 'blocking' || f.debate !== 'downgraded');
}

type Asks = TaskDetail['asks'];

export interface FindingOffer {
  /** "Ask agent to fix" is shown, and usable unless `blocked` says why not. */
  fix: { blocked: string | null } | null;
  /** "Not a problem" is shown. */
  dismiss: boolean;
  /** "Bring back" is shown, for a finding the person set aside. */
  restore: boolean;
}

/**
 * What one finding offers. The fix button is there only while the pull request waits for the
 * person (the engine refuses it in any other state); when something else stands in the way, such as
 * a pull request Masna did not open, it stays and says why. A page that was not told what may be
 * asked (`asks` absent) offers everything and lets the engine answer. `settled`: the challenger
 * already rated it lower, so it sits with the settled ones.
 */
export function findingOffer(f: { key?: string; dismissed?: unknown }, state: string, asks?: Asks | null, settled = false): FindingOffer {
  if (!f.key || (state !== 'pr_open' && state !== 'stuck')) return { fix: null, dismiss: false, restore: false };
  const may = !asks || asks.dismiss === null;
  if (f.dismissed) return { fix: null, dismiss: false, restore: may };
  // One the challenger already talked down needs no setting aside.
  // A stuck task takes it too, unless it stopped somewhere a fix cannot pick it up.
  const fix = state === 'pr_open' ? { blocked: asks?.fix ?? null } : asks && asks.fix === null ? { blocked: null } : null;
  return { fix, dismiss: may && !settled, restore: false };
}

/** A finding's lines in the file on GitHub, at the commit that was reviewed. */
export function findingLink(repo: string | null | undefined, commit: string | null | undefined, f: Pick<FindingRow, 'file' | 'lines'>): string | null {
  if (!repo || !commit || !f.file || !/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^[0-9a-f]{7,40}$/i.test(commit)) return null;
  const path = f.file.split('/').map(encodeURIComponent).join('/');
  const lines = f.lines ? `#L${f.lines[0]}${f.lines[1] !== f.lines[0] ? `-L${f.lines[1]}` : ''}` : '';
  return `https://github.com/${repo}/blob/${commit}/${path}${lines}`;
}

/** What the bar says about the findings ticked to be fixed together. */
export function fixPickLabel(n: number): string {
  return n === 1 ? '1 finding picked' : `${n} findings picked, sent as one round`;
}
