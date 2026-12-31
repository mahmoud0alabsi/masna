// The planner writes markdown with headings. The Plan tab shows its parts in the order a person needs
// them. A plan without headings is shown as written.

export interface PlanPart {
  title: string;
  body: string;
}

/** Splits at headings, leaving headings inside code fences alone. Text before the first heading has no title. */
export function planParts(markdown: string): PlanPart[] {
  const parts: PlanPart[] = [];
  let part: { title: string; lines: string[] } = { title: '', lines: [] };
  let fence = false;
  const close = () => {
    const body = part.lines.join('\n').trim();
    if (body) parts.push({ title: part.title, body });
  };
  for (const line of markdown.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const head = !fence && /^#{1,4}\s+(.+?)\s*#*$/.exec(line);
    if (head) {
      close();
      part = { title: head[1], lines: [] };
    } else part.lines.push(line);
  }
  close();
  return parts;
}

export type PlanRole = 'summary' | 'questions' | 'risks' | 'steps' | 'files' | 'tests' | 'scope' | 'other';

export function planRole(title: string): PlanRole {
  if (/^what (will )?chang|^summary|^overview/i.test(title)) return 'summary';
  // Plans written before the two had a part each say "Risks and open questions": nothing tells which
  // line is which, so it is read as risks and keeps its own title.
  if (/\brisks?\b/i.test(title)) return 'risks';
  if (/open questions?|^questions\b/i.test(title)) return 'questions';
  if (/^steps$/i.test(title)) return 'steps';
  if (/^files\b/i.test(title)) return 'files';
  if (/^tests?\b/i.test(title)) return 'tests';
  if (/out of scope|not in scope|non-goals/i.test(title)) return 'scope';
  return 'other';
}

const BULLET = /^[-*+]\s+/;
const ITEM = /^(?:[-*+]|\d+[.)])\s+/;

/**
 * The opening sentence of a part, to set a size larger: its first paragraph, or its first bullet
 * when that bullet stands alone; of a long paragraph, its first sentences. Nothing is taken from
 * a long bullet, a bullet with bullets of its own, a numbered list, a table, a quote or code: then the part reads as written.
 */
export function splitLead(body: string, max = 420): { lead: string; rest: string } {
  const none = { lead: '', rest: body };
  const lines = body.split('\n');
  const first = lines[0] ?? '';
  if (!first.trim() || /^\s|^(```|~~~|\||>|#|\d+[.)]\s)/.test(first)) return none;
  const bullet = BULLET.test(first);
  let end = 1;
  while (end < lines.length && lines[end].trim() && !ITEM.test(lines[end].trim()) && !/^\s*(```|~~~|\||>|#)/.test(lines[end])) end++;
  // A bullet followed by indented bullets is a heading for them: it stays with them.
  if (bullet && end < lines.length && /^\s+\S/.test(lines[end])) return none;
  // A paragraph that runs straight into a list or code introduces it ("Two changes:").
  if (!bullet && end < lines.length && lines[end].trim()) return none;
  const lead = lines.slice(0, end).map((l) => l.trim()).join(' ').replace(BULLET, '');
  const after = lines.slice(end).join('\n').trim();
  if (lead.length <= max) return { lead, rest: after };
  // A long opening paragraph gives its first sentences, cut where a sentence ends outside code.
  if (bullet) return none;
  let cut = 0;
  for (const m of lead.matchAll(/[.!?] (?=[A-Z`"'(])/g)) {
    if (m.index + 1 > 320) break;
    if ((lead.slice(0, m.index).match(/`/g)?.length ?? 0) % 2 === 0) cut = m.index + 1;
  }
  if (cut < 40) return none;
  return { lead: lead.slice(0, cut), rest: [lead.slice(cut).trim(), after].filter(Boolean).join('\n\n') };
}

/** How many things a part lists: its top-level bullets or numbered lines, leaving code fences alone. */
export function countItems(body: string): number {
  let fence = false;
  let n = 0;
  for (const line of body.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    else if (!fence && ITEM.test(line)) n++;
  }
  return n;
}

// The same rule as src/tasks/open-questions.ts, which decides whether a plan starts on its own.
const NOTHING = /^[\s*+-]*(none|n\/a|no open questions)(\s*$|\s*[.,;:(–—-][^?]*$)/i;

/** How many questions a part asks, for its heading. */
export const countQuestions = (body: string): number => (questionItems(body).length ? countItems(body) : 0);

/** Each question of the questions parts: a top-level bullet or numbered line with the lines under it. Text before the first is its own. */
export function questionItems(body: string): string[] {
  const out: string[] = [];
  let fence = false;
  for (const line of body.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (!fence && ITEM.test(line)) out.push(line.replace(ITEM, ''));
    else if (line.trim()) {
      if (out.length) out[out.length - 1] += `\n${line.trim()}`;
      else out.push(line.trim());
    }
  }
  // The planner should leave an empty section out, but may write "None" in it instead.
  return out.filter((q) => !NOTHING.test(q));
}

/** The note that sends your answers to the planner, or null when you answered nothing. */
export function answersNote(questions: string[], answers: string[]): string | null {
  const said = questions.flatMap((q, i) => (answers[i]?.trim() ? [`Question: ${q.replace(/\s*\n\s*/g, ' ')}\nMy answer: ${answers[i].trim()}`] : []));
  if (!said.length) return null;
  const rest = said.length < questions.length ? ' For the questions I did not answer, keep what the plan does.' : '';
  return `Answers to your open questions:\n\n${said.join('\n\n')}\n\nUpdate the plan to match.${rest} List under Open questions only what is still undecided.`;
}

/** The numbered steps of the plan's Steps part, or null when it is not one plain numbered list. */
export function planSteps(body: string): string[] | null {
  const out: string[] = [];
  for (const line of body.split('\n')) {
    if (!line.trim()) continue;
    const item = /^\s*\d+[.)]\s+(.+?)\s*$/.exec(line);
    if (!item) return null;
    out.push(item[1]);
  }
  return out.length ? out : null;
}

export interface PlanFile {
  path: string;
  /** The plan says it creates this file. */
  isNew: boolean;
  /** What the plan says it does there, when it says so right after the path. */
  note: string;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The files the plan names, each with what its Files part says about it: "(new)" after the path,
 * and a note after a colon. The part may name a file by its full path or, in a list of one
 * folder's files, by its name alone. `extra` says the part holds words this list does not show.
 */
export function planFileRows(files: string[], body: string): { rows: PlanFile[]; extra: boolean } {
  let left = body;
  const rows = files.map((path) => {
    const name = path.split('/').pop() ?? path;
    for (const said of path === name ? [path] : [path, name]) {
      const m = new RegExp('`' + escapeRe(said) + '`([ \\t]*\\((?:new|added|created?|to create)\\b[^)\\n]*\\))?(?:[ \\t]*(?::|[\u2014\u2013]|-)[ \\t]+([^\\n]+))?', 'i').exec(left);
      if (!m) continue;
      left = left.slice(0, m.index) + left.slice(m.index + m[0].length);
      return { path, isNew: Boolean(m[1]), note: (m[2] ?? '').trim() };
    }
    return { path, isNew: false, note: '' };
  });
  // What is left once the paths, marks and notes are out: list marks, commas and labels say nothing more.
  const words = left.replace(/`[^`\n]*`/g, ' x ').replace(/\b(tests?|docs?|and|x)\b/gi, ' ').replace(/[^\p{L}\p{N}]+/gu, '');
  return { rows, extra: words.length > 0 };
}

/** Files by folder, in the order the plan lists them, for a list that names each folder once. */
export function filesByFolder(rows: PlanFile[]): { dir: string; files: (PlanFile & { name: string })[] }[] {
  const out: { dir: string; files: (PlanFile & { name: string })[] }[] = [];
  for (const r of rows) {
    const cut = r.path.lastIndexOf('/') + 1;
    const dir = r.path.slice(0, cut);
    let group = out.find((g) => g.dir === dir);
    if (!group) out.push((group = { dir, files: [] }));
    group.files.push({ ...r, name: r.path.slice(cut) });
  }
  return out;
}

export interface PlanLayout {
  /** The plan follows the planner's headings. When false the page shows it as written. */
  shaped: boolean;
  /** Text before the first heading. */
  intro: string;
  summary: PlanPart | null;
  /** What the planner needs the person to decide. */
  questions: PlanPart[];
  risks: PlanPart[];
  steps: PlanPart | null;
  files: PlanPart | null;
  tests: PlanPart | null;
  scope: PlanPart[];
  other: PlanPart[];
}

/** The plan's parts by what a reviewer does with them. A plan with none of the known parts is not shaped. */
export function planLayout(markdown: string): PlanLayout {
  const parts = planParts(markdown);
  const of = (role: PlanRole) => parts.filter((x) => x.title && planRole(x.title) === role);
  // A second part of a kind that has one place (two "Steps") stays where the planner put it, among the others.
  const one = (role: PlanRole) => of(role)[0] ?? null;
  const taken = new Set<PlanPart>([one('summary'), one('steps'), one('files'), one('tests'), ...of('questions'), ...of('risks'), ...of('scope')].filter((x): x is PlanPart => Boolean(x)));
  return {
    shaped: taken.size > 0,
    intro: parts.filter((x) => !x.title).map((x) => x.body).join('\n\n'),
    summary: one('summary'),
    questions: of('questions'),
    risks: of('risks'),
    steps: one('steps'),
    files: one('files'),
    tests: one('tests'),
    scope: of('scope'),
    other: parts.filter((x) => x.title && !taken.has(x)),
  };
}

/** What the timeline knows about the plan: when the one shown was written, how many came before it and why the last was replaced, and when it was approved. */
export interface PlanStory {
  writtenAt: string | null;
  /** Plans written before the one shown. */
  earlier: number;
  /** Why the plan before this one was set aside. */
  why: 'request' | 'asked' | null;
  approvedAt: string | null;
}

interface StoryStep {
  at: string;
  stage: string;
  kind: string;
  part?: string;
  icon?: string;
  current?: boolean;
  replaced?: boolean;
}

/** Reads the plan's story from the task's timeline (newest first). */
export function planStory(history: StoryStep[]): PlanStory {
  const steps = history.filter((h) => !h.current);
  const written = steps.filter((h) => h.part === 'plan');
  const at = written[0]?.at ?? null;
  const prior = written[1]?.at;
  // Between the two newest plans: the request changed (an edit), or the person asked for changes.
  const between = at && prior ? steps.filter((h) => h.at <= at && h.at >= prior && h.part !== 'plan') : [];
  const why = between.some((h) => h.stage === 'approve' && h.kind === 'info' && h.icon === 'person') ? 'asked' : between.some((h) => h.stage === 'plan' && h.icon === 'edit') || written[1]?.replaced ? 'request' : null;
  const approved = steps.find((h) => h.part === 'approve');
  return { writtenAt: at, earlier: Math.max(0, written.length - 1), why: written.length > 1 ? why : null, approvedAt: approved && at && approved.at >= at ? approved.at : null };
}

/** Why a kept plan was replaced, to finish "Replaced because …". */
export function replacedBecause(why: 'asked' | 'request' | 'again'): string {
  return why === 'asked' ? 'you asked for changes' : why === 'request' ? 'the request changed' : 'the task was planned again';
}

export interface EarlierSummary {
  /** The folded line above the plan. */
  line: string;
  /** Earlier plans the timeline knows of whose text was not kept (replaced before Masna kept them, or past the last few). */
  unkept: number;
}

/**
 * What the page says about the plans before this one, or null when it is the first. `kept`: the
 * stored earlier plans, newest first. The timeline counts every plan written; the stored ones can
 * be fewer, and on a task whose timeline was cut they can be more.
 */
export function earlierSummary(story: Pick<PlanStory, 'earlier' | 'why'>, kept: { why: 'asked' | 'request' | 'again' }[]): EarlierSummary | null {
  const count = Math.max(story.earlier, kept.length);
  if (!count) return null;
  const last = kept[0]?.why;
  const why = last === 'asked' || last === 'request' ? last : last === 'again' ? null : story.why;
  const what = count === 1 ? 'an earlier plan' : `${count} earlier plans`;
  const line = why === 'asked' ? `It replaces ${what}${count === 1 ? '' : ', the last'} you asked to change` : why === 'request' ? `It replaces ${what}${count === 1 ? '' : ', the last'} written before the request changed` : `It replaces ${what}`;
  return { line, unkept: Math.max(0, story.earlier - kept.length) };
}

/** Keeps the line breaks a person typed: markdown would otherwise run plain lines together. */
export function keepLines(text: string): string {
  let fence = false;
  return text
    .split('\n')
    .map((line, i, all) => {
      if (/^\s*(```|~~~)/.test(line)) fence = !fence;
      const next = all[i + 1];
      const plain = (l: string) => l.trim() !== '' && !/^\s*([-*+>#|]|\d+\.\s|```|~~~)/.test(l);
      return !fence && next !== undefined && plain(line) && plain(next) ? `${line}  ` : line;
    })
    .join('\n');
}

/**
 * The steps of a built plan the Plan tab shows before "N more steps": the first few, and every
 * step that is not plainly done, since those are the ones to look at. A short plan shows whole.
 */
export function shownSteps<T extends { status: string }>(steps: T[], first = 4): T[] {
  if (steps.length <= first + 2) return steps;
  return steps.filter((s, i) => i < first || s.status !== 'done');
}
