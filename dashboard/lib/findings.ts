// What the reviewer and the challenger found, as the Review tab lists it: each finding with a
// severity word, one sentence, who raised it and who agreed, split into what is worth a look and
// what was minor and already settled. Pure, so the rule is tested alone.

import type { TaskDetail } from '@api/types.ts';

type Finding = TaskDetail['task']['findings'][number];

export interface FindingRow {
  severity: 'Blocking' | 'Minor';
  /** The finding in one sentence. */
  title: string;
  /** Whatever the reviewer wrote after that sentence. */
  rest: string;
  /** Who raised it and who agreed: "Reviewer and challenger agree." */
  who: string;
  /** The challenger's reason, when it disagreed or rated it lower. */
  challenge?: string;
  /** "src/lib/accounts.ts:14-38" */
  where?: string;
  file?: string;
  lines?: [number, number];
  evidence?: string;
}

export interface FindingList {
  /** Still standing: blocking, or not talked down by the challenger. */
  look: FindingRow[];
  /** Minor, and the challenger rated them lower. */
  settled: FindingRow[];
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
  const [title, rest] = sentences(f.message);
  const where = f.file ? `${f.file}${f.lines ? `:${f.lines[0]}${f.lines[1] !== f.lines[0] ? `-${f.lines[1]}` : ''}` : ''}` : undefined;
  return {
    severity: f.severity === 'blocking' ? 'Blocking' : 'Minor',
    title,
    rest,
    who: who(f),
    ...(f.challenge ? { challenge: f.challenge } : {}),
    ...(where ? { where, file: f.file } : {}),
    ...(f.lines ? { lines: f.lines } : {}),
    ...(f.evidence ? { evidence: f.evidence } : {}),
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Blocking first, then by priority; the order the reviewer gave is kept among equals. */
export function findingList(findings: Finding[]): FindingList {
  const sorted = [...findings].sort((a, b) => Number(b.severity === 'blocking') - Number(a.severity === 'blocking') || (b.priority ?? 0) - (a.priority ?? 0));
  const standing = (f: Finding) => f.severity === 'blocking' || f.debate !== 'downgraded';
  const look = sorted.filter(standing).map(row);
  const settled = sorted.filter((f) => !standing(f)).map(row);
  const parts = [look.length ? `${look.length} worth a look` : '', settled.length ? `${settled.length} minor and settled` : ''].filter(Boolean);
  return { look, settled, count: parts.join(', ') || 'Nothing found' };
}

/** A finding's lines in the file on GitHub, at the commit that was reviewed. */
export function findingLink(repo: string | null | undefined, commit: string | null | undefined, f: Pick<FindingRow, 'file' | 'lines'>): string | null {
  if (!repo || !commit || !f.file || !/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^[0-9a-f]{7,40}$/i.test(commit)) return null;
  const path = f.file.split('/').map(encodeURIComponent).join('/');
  const lines = f.lines ? `#L${f.lines[0]}${f.lines[1] !== f.lines[0] ? `-L${f.lines[1]}` : ''}` : '';
  return `https://github.com/${repo}/blob/${commit}/${path}${lines}`;
}
