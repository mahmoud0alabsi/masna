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

export type PlanRole = 'summary' | 'questions' | 'steps' | 'other';

export function planRole(title: string): PlanRole {
  if (/^what (will )?chang|^summary|^overview/i.test(title)) return 'summary';
  if (/open question|risks/i.test(title)) return 'questions';
  if (/^steps$/i.test(title)) return 'steps';
  return 'other';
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
