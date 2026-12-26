// Which settings section the reader is in, from where each section's top sits on screen, and
// splitting engine text with `backticks` into plain and code parts. Pure, so both are tested.

export interface SectionTop {
  id: string;
  top: number;
}

/** The last section whose top has scrolled past the line; the last one at the bottom of the page. */
export function activeSection(sections: SectionTop[], o: { line: number; atBottom: boolean }): string | null {
  if (!sections.length) return null;
  if (o.atBottom) return sections[sections.length - 1].id;
  let active = sections[0].id;
  for (const s of sections) if (s.top <= o.line) active = s.id;
  return active;
}

export function inlineCode(text: string): { code: boolean; text: string }[] {
  const parts = text.split('`');
  if (parts.length < 3 || parts.length % 2 === 0) return [{ code: false, text }];
  return parts.map((t, i) => ({ code: i % 2 === 1, text: t })).filter((p) => p.text !== '');
}

/**
 * Parts that were sections of their own, or had another name, before Settings was regrouped, and
 * the section each is in now. Where a part still has its own id on the page, the jump lands on it.
 */
const MOVED: Record<string, string> = {
  you: 'computer',
  credentials: 'agents',
  engine: 'queue',
  workers: 'queue',
  workflow: 'tasks',
  linear: 'tasks',
  board: 'tasks',
  after: 'merge',
};

/**
 * The section of this page that a #hash names: itself, or the section that now holds it for a
 * link from before the regrouping. Null when the hash names nothing on this page.
 */
export function sectionOfHash(hash: string, ids: string[]): string | null {
  if (!hash) return null;
  if (ids.includes(hash)) return hash;
  const now = MOVED[hash];
  return now && ids.includes(now) ? now : null;
}
