// Old dashboard addresses — links the factory already posted in PR comments and check runs,
// bookmarks of the server-rendered pages, and plan 2's few days at /app — and where each one
// lives now. Path segments stay percent-encoded as they came in.

type Rule = [RegExp, (m: RegExpExecArray, search: string) => string];

const RULES: Rule[] = [
  [/^\/projects\/([^/]+)$/, (m, q) => `/p/${m[1]}/prs${q}`],
  [/^\/projects\/([^/]+)\/prs\/(\d+)$/, (m, q) => `/p/${m[1]}/prs/${m[2]}${q}`],
  [/^\/projects\/([^/]+)\/tasks$/, (m, q) => `/p/${m[1]}/tasks${q}`],
  [/^\/projects\/([^/]+)\/tasks\/new$/, (m, q) => `/p/${m[1]}/tasks/new${q}`],
  [/^\/tasks\/(\d+)\/proof\/([^/]+)$/, (m) => `/api/tasks/${m[1]}/proof/${m[2]}`],
  [/^\/activity$/, (_m, q) => `/ledger${q}`],
  [/^\/app$/, (_m, q) => `/${q}`],
  // Leading slashes collapse to one: `//host` in a Location would leave the site.
  [/^\/app(\/.*)$/, (m, q) => `/${m[1].replace(/^[/\\]+/, '')}${q}`],
];

/**
 * The new location for an old dashboard address (path plus the kept query), or null when the
 * path is not an old address. `/tasks/<n>` names a task by its id, from before each project numbered
 * its own: it needs the task's project and number. An unknown task is null.
 */
export async function legacyRedirect(
  path: string,
  search: string,
  findTask: (id: number) => Promise<{ project: string; num: number } | null>,
): Promise<string | null> {
  const task = /^\/tasks\/([1-9]\d*)$/.exec(path); // the app reads ids without leading zeros
  if (task) {
    const t = await findTask(Number(task[1]));
    return t ? `/p/${encodeURIComponent(t.project)}/tasks/${t.num}${search}` : null;
  }
  for (const [re, to] of RULES) {
    const m = re.exec(path);
    if (m) return to(m, search);
  }
  return null;
}
