// The notes of one release, as written in releases/*.md. No Node imports: the website reads the
// same files with this parser (site/src/pages/changelog.astro).

export interface ReleaseSection {
  heading: string;
  items: string[];
}

export interface ReleaseNotes {
  version: string;
  /** YYYY-MM-DD, or '' for releases/next.md, which has no date until it is released. */
  date: string;
  title: string;
  sections: ReleaseSection[];
}

/** Front matter (date, title), then `## Heading` blocks of `- item` lines; an indented line continues an item. */
export function parseRelease(version: string, text: string): ReleaseNotes {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  const meta = (key: string): string => new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(m?.[1] ?? '')?.[1].trim() ?? '';
  const sections: ReleaseSection[] = [];
  for (const line of (m ? m[2] : text).split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(line)?.[1];
    if (heading) {
      sections.push({ heading, items: [] });
      continue;
    }
    const items = sections.at(-1)?.items;
    if (!items) continue;
    const item = /^-\s+(.+?)\s*$/.exec(line)?.[1];
    if (item) items.push(item);
    else if (/^\s+\S/.test(line) && items.length) items[items.length - 1] += ` ${line.trim()}`;
  }
  return { version, date: meta('date'), title: meta('title'), sections: sections.filter((s) => s.items.length) };
}

/** -1, 0 or 1 for X.Y.Z versions; what follows "+" or "-" is ignored (the :edge image is "0.7.2+abc"). */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split(/[+-]/)[0].split('.').map((n) => Number(n) || 0));
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0) ? 1 : -1;
  return 0;
}
