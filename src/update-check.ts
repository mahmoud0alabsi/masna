// "A newer Masna is out" for `masna serve` and `masna doctor`. At most one registry request a day
// (the answer is kept in $MASNA_HOME/update-check.json), with a short timeout, and only for a person
// at a terminal: never for --json, CI, coding agents' pipes, or with MASNA_NO_UPDATE_CHECK=1.
import fs from 'node:fs';
import path from 'node:path';
import { inContainer } from './container.ts';
import { VERSION } from './version.ts';

// The command is `masna`; npm refused that name for the package (too close to asn1 and hasha).
export const PACKAGE = '@masna-dev/cli';
const DAY = 24 * 60 * 60 * 1000;
const CACHE = 'update-check.json';

/** How this copy of Masna was installed, which decides how to update it. */
export type InstallKind = 'npm' | 'docker' | 'clone';

export function installKind(env: NodeJS.ProcessEnv = process.env, selfUrl = import.meta.url): InstallKind {
  if (inContainer(env)) return 'docker';
  return selfUrl.endsWith('.ts') ? 'clone' : 'npm';
}

/** Whether a check may run at all. */
export function updateCheckWanted(o: { tty: boolean; json?: boolean; env?: NodeJS.ProcessEnv }): boolean {
  const env = o.env ?? process.env;
  if (!o.tty || o.json) return false;
  if (env.MASNA_NO_UPDATE_CHECK === '1' || env.CI) return false;
  return true;
}

/** -1, 0 or 1 for plain X.Y.Z versions; anything after "-" or "+" is ignored. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.replace(/^v/, '').split(/[-+]/)[0].split('.').map((n) => Number(n) || 0);
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < 3; i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0) ? 1 : -1;
  }
  return 0;
}

/** The one line to show, or null when this copy is current. */
export function updateMessage(current: string, latest: string | null, kind: InstallKind): string | null {
  if (!latest || current === 'unknown' || compareVersions(latest, current) <= 0) return null;
  const how = {
    npm: `npm update -g ${PACKAGE}`,
    docker: 'docker compose pull, then docker compose up -d',
    clone: 'git pull, then npm install and npm run dashboard:build',
  }[kind];
  return `Masna ${latest} is out (you have ${current}). Update: ${how}`;
}

type Fetch = (url: string, init: { signal: AbortSignal }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

/**
 * The newest published version: from the day-old cache when it is fresh, else from the npm
 * registry. Null when it cannot tell (offline, slow, not published yet); never throws.
 */
export async function latestVersion(
  home: string,
  o: { now?: number; fetch?: Fetch; timeoutMs?: number } = {},
): Promise<string | null> {
  const now = o.now ?? Date.now();
  const file = path.join(home, CACHE);
  try {
    const cached = JSON.parse(fs.readFileSync(file, 'utf8')) as { checkedAt?: number; latest?: string | null };
    if (typeof cached.checkedAt === 'number' && now - cached.checkedAt < DAY) return cached.latest ?? null;
  } catch {
    // no cache yet
  }
  let latest: string | null = null;
  try {
    const res = await (o.fetch ?? (fetch as unknown as Fetch))(`https://registry.npmjs.org/${PACKAGE.replace('/', '%2F')}/latest`, {
      signal: AbortSignal.timeout(o.timeoutMs ?? 2000),
    });
    if (res.ok) {
      const v = ((await res.json()) as { version?: unknown }).version;
      if (typeof v === 'string' && /^\d+\.\d+\.\d+/.test(v)) latest = v;
    }
  } catch {
    return null; // offline or slow: ask again next time
  }
  try {
    if (fs.existsSync(home)) fs.writeFileSync(file, `${JSON.stringify({ checkedAt: now, latest })}\n`);
  } catch {
    // a read-only home only means asking again tomorrow
  }
  return latest;
}

/** latestVersion + updateMessage for this copy of Masna. */
export async function checkForUpdate(home: string): Promise<string | null> {
  return updateMessage(VERSION, await latestVersion(home), installKind());
}
