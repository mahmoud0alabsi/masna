// What `npm run release` does with releases/next.md: draft it from commit messages, and date it.

/** A starting point for releases/next.md: each feat and fix commit, to be put in plain words. */
export function draftNotes(subjects: string[]): string {
  const of = (type: string): string[] =>
    subjects
      .map((s) => new RegExp(`^${type}(?:\\([^)]*\\))?!?:\\s*(.+?)(?:\\s*\\(#\\d+\\))?$`).exec(s)?.[1])
      .filter((s): s is string => Boolean(s))
      .map((s) => `- ${s[0].toUpperCase()}${s.slice(1)}.`);
  const section = (heading: string, items: string[]) => (items.length ? `\n## ${heading}\n${items.join('\n')}\n` : '');
  return `---\ntitle: \n---\n${section('New', of('feat'))}${section('Fixed', of('fix'))}`;
}

/** next.md with its release date in the front matter. */
export const datedNotes = (text: string, date: string): string => text.replace(/^---\r?\n(?:date:.*\r?\n)?/, `---\ndate: ${date}\n`);
