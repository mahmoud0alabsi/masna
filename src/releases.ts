// "What's new": the release notes that ship with this copy of Masna, and the last version this
// computer's person has seen them for ($MASNA_HOME/releases-seen.json).
import fs from 'node:fs';
import path from 'node:path';
import { compareVersions, parseRelease, type ReleaseNotes } from './release-notes.ts';
import { VERSION } from './version.ts';

const DIR = new URL('../releases/', import.meta.url);
const SEEN = 'releases-seen.json';
/** Someone who skipped many versions gets the newest few; the website has the rest. */
const MOST = 5;

export interface ReleasesView {
  current: string;
  /** The notes of the newest release this copy has, for "What's new" in the menu. */
  latest: ReleaseNotes | null;
  /** Releases that arrived since the person last looked, newest first. */
  unseen: ReleaseNotes[];
}

/** Every release up to `current`, newest first. releases/next.md is not one yet. */
export function readReleases(current = VERSION, dir: URL | string = DIR): ReleaseNotes[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const root = dir instanceof URL ? dir : new URL(`file://${path.resolve(dir)}/`);
  return names
    .map((n) => /^(\d+\.\d+\.\d+)\.md$/.exec(n)?.[1])
    .filter((v): v is string => Boolean(v) && compareVersions(v!, current) <= 0)
    .sort((a, b) => compareVersions(b, a))
    .map((v) => parseRelease(v, fs.readFileSync(new URL(`${v}.md`, root), 'utf8')));
}

function seen(home: string): string | null {
  try {
    const v = (JSON.parse(fs.readFileSync(path.join(home, SEEN), 'utf8')) as { version?: unknown }).version;
    return typeof v === 'string' ? v : null;
  } catch {
    return null;
  }
}

export function markSeen(home: string, version = VERSION): void {
  try {
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, SEEN), `${JSON.stringify({ version })}\n`);
  } catch (e) {
    console.error(`releases: ${(e as Error).message}`); // the card shows again next time
  }
}

/** Run when the engine starts. A first install has nothing "new": with no project yet, it starts as seen. */
export function initSeen(home: string, projects: number, version = VERSION): void {
  if (!projects && seen(home) === null) markSeen(home, version);
}

export function releasesView(home: string, current = VERSION, dir: URL | string = DIR): ReleasesView {
  const all = readReleases(current, dir);
  const last = seen(home);
  // Someone who had Masna before it kept this file sees the release they are on.
  const unseen = last === null ? all.slice(0, 1) : all.filter((r) => compareVersions(r.version, last) > 0).slice(0, MOST);
  return { current, latest: all[0] ?? null, unseen };
}
