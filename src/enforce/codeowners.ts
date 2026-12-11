// CODEOWNERS: in gate style GitHub stops enforcing it, so the factory does.

import picomatch from 'picomatch';

export interface OwnerRule {
  pattern: string;
  owners: string[];
  match: (path: string) => boolean;
}

/** gitignore-style pattern → matcher, as GitHub reads CODEOWNERS. */
function compile(pattern: string): (path: string) => boolean {
  let p = pattern;
  const anchored = p.startsWith('/');
  if (anchored) p = p.slice(1);
  const dir = p.endsWith('/');
  if (dir) p = p.slice(0, -1);
  if (!anchored && !p.includes('/')) p = `**/${p}`;
  const globs = p === '**/*' ? ['**'] : dir ? [`${p}/**`] : [p, `${p}/**`];
  return picomatch(globs, { dot: true });
}

export function parseCodeowners(text: string): OwnerRule[] {
  const rules: OwnerRule[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/(^|\s)#.*$/, '').trim();
    if (!line) continue;
    const [pattern, ...owners] = line.split(/\s+/);
    rules.push({ pattern, owners: owners.map((o) => o.replace(/^@/, '').toLowerCase()), match: compile(pattern) });
  }
  return rules;
}

/** One owner set per path that has owners (the last matching rule wins); identical sets once. */
export function ownersFor(rules: OwnerRule[], paths: string[]): string[][] {
  const out: string[][] = [];
  for (const p of paths) {
    let hit: OwnerRule | undefined;
    for (const r of rules) if (r.match(p)) hit = r;
    if (!hit?.owners.length) continue;
    if (!out.some((s) => s.join(' ') === hit!.owners.join(' '))) out.push(hit.owners);
  }
  return out;
}
