// The diff as a reviewer reads it: lock files say nothing a person would review and crowd out code, so
// they are left out; and what does not fit is named, so no reviewed file goes missing without a word.

/** A diff longer than this is cut to whole files. */
export const MAX_DIFF = 120_000;

const LOCK_FILES = new Set([
  'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'deno.lock',
  'poetry.lock', 'uv.lock', 'Pipfile.lock', 'pdm.lock', 'Cargo.lock', 'composer.lock', 'Gemfile.lock', 'go.sum', 'Podfile.lock', 'pubspec.lock',
]);

const nameOf = (section: string) => /^diff --git a\/.* b\/(.*)$/m.exec(section)?.[1] ?? '';

export function reviewDiff(patch: string, max = MAX_DIFF): string {
  const sections = patch.split(/^(?=diff --git )/m);
  const locks: string[] = [];
  const kept = sections.filter((s) => {
    const name = nameOf(s);
    if (!name || !LOCK_FILES.has(name.slice(name.lastIndexOf('/') + 1))) return true;
    locks.push(name);
    return false;
  });
  let shown = '';
  const cut: string[] = [];
  for (const s of kept) {
    if (shown.length + s.length <= max) {
      shown += s;
      continue;
    }
    const gone = /^deleted file mode /m.test(s) ? ' (deleted)' : '';
    // Nothing shown yet: the start of this file is better than an empty diff.
    if (!shown) {
      shown = `${s.slice(0, max)}\n`;
      cut.push(`${nameOf(s) || 'the diff'} (only the start is shown)`);
    } else cut.push(`${nameOf(s)}${gone}`);
  }
  const notes = [
    cut.length ? `[Not in the diff, it is too large. Open each of these files and review it:\n${cut.map((c) => `- ${c}`).join('\n')}\n]` : '',
    locks.length ? `[Lock files left out of the diff: ${locks.join(', ')}]` : '',
  ].filter(Boolean);
  return notes.length ? `${shown}${notes.join('\n')}\n` : shown;
}
