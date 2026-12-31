// npm run release [patch|minor|major]   (default patch)
// releases/next.md holds what is new; it becomes releases/X.Y.Z.md in the release commit. Without it,
// this writes a draft from the commit messages and stops, for you to put in plain words.
// Checks main is clean and green, bumps package.json, and makes the commit and the vX.Y.Z tag.
// Pushing is yours: `git push --follow-tags`. GitHub then builds the image for amd64 and arm64,
// publishes :X.Y.Z, :X.Y and :latest, stages @masna-dev/cli@X.Y.Z on npm for your approval, builds the Mac
// app, and writes the GitHub Release with its .dmg
// (.github/workflows/release.yml).
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { parseRelease } from '../src/release-notes.ts';
import { datedNotes, draftNotes } from './release-draft.ts';

const bump = process.argv[2] ?? 'patch';
if (!['patch', 'minor', 'major'].includes(bump)) fail(`usage: npm run release [patch|minor|major]   (got "${bump}")`);

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
if (branch !== 'main') fail(`releases are cut from main; you are on ${branch}`);
if (git('status', '--porcelain', '--untracked-files=no')) fail('commit or stash your changes first: the release commit should hold only the version');

const NEXT = 'releases/next.md';
if (!fs.existsSync(NEXT)) {
  const last = git('describe', '--tags', '--abbrev=0');
  fs.writeFileSync(NEXT, draftNotes(git('log', '--no-merges', '--format=%s', `${last}..HEAD`).split('\n')));
  fail(`wrote a draft to ${NEXT} from the commits since ${last}. Edit it, then run this again.`);
}
const notes = parseRelease('next', fs.readFileSync(NEXT, 'utf8'));
if (!notes.title || !notes.sections.length) fail(`${NEXT} needs a title and at least one "- " line under a "## " heading`);

for (const script of ['typecheck', 'test']) {
  console.log(`npm run ${script}…`);
  if (spawnSync('npm', ['run', '--silent', script], { stdio: 'inherit' }).status !== 0) fail(`${script} failed: nothing was changed`);
}

const r = spawnSync('npm', ['version', bump, '--no-git-tag-version'], { stdio: ['inherit', 'pipe', 'inherit'], encoding: 'utf8' });
if (r.status !== 0) fail('npm version failed: nothing was changed');
const tag = r.stdout.trim().split('\n').pop()!;
const file = `releases/${tag.slice(1)}.md`;
fs.writeFileSync(file, datedNotes(fs.readFileSync(NEXT, 'utf8'), new Date().toISOString().slice(0, 10)));
fs.rmSync(NEXT);
git('add', 'package.json', 'package-lock.json', file);
// next.md may never have been committed; if it was, its removal belongs in this commit too.
git('add', '--all', '--', 'releases');
git('commit', '-m', `release: ${tag}`);
git('tag', '--annotate', tag, '-m', `release: ${tag}`);
console.log(`\nMade the commit and the tag ${tag}. To publish it:\n\n    git push --follow-tags\n\nGitHub then publishes ghcr.io/<owner>/masna:${tag.slice(1)} (and :latest), writes the release notes, and stages @masna-dev/cli@${tag.slice(1)} on npm.\nThe npm version goes live when you approve it with 2FA: on npmjs.com under Staged Packages, or\nwith npm stage list @masna-dev/cli, then npm stage approve <stage-id>.`);

function fail(message: string): never {
  console.error(`release: ${message}`);
  process.exit(1);
}
