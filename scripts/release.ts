// npm run release [patch|minor|major]   (default patch)
// Checks main is clean and green, bumps package.json, and makes the commit and the vX.Y.Z tag.
// Pushing is yours: `git push --follow-tags`. GitHub then builds the image for amd64 and arm64,
// publishes :X.Y.Z, :X.Y and :latest, stages @masna-dev/cli@X.Y.Z on npm for your approval, builds the Mac
// app, and writes the GitHub Release with its .dmg
// (.github/workflows/release.yml).
import { execFileSync, spawnSync } from 'node:child_process';

const bump = process.argv[2] ?? 'patch';
if (!['patch', 'minor', 'major'].includes(bump)) fail(`usage: npm run release [patch|minor|major]   (got "${bump}")`);

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
if (branch !== 'main') fail(`releases are cut from main; you are on ${branch}`);
if (git('status', '--porcelain', '--untracked-files=no')) fail('commit or stash your changes first: the release commit should hold only the version');

for (const script of ['typecheck', 'test']) {
  console.log(`npm run ${script}…`);
  if (spawnSync('npm', ['run', '--silent', script], { stdio: 'inherit' }).status !== 0) fail(`${script} failed: nothing was changed`);
}

const r = spawnSync('npm', ['version', bump, '--message', 'release: v%s'], { stdio: ['inherit', 'pipe', 'inherit'], encoding: 'utf8' });
if (r.status !== 0) fail('npm version failed: nothing was tagged');
const tag = r.stdout.trim().split('\n').pop()!;
console.log(`\nMade the commit and the tag ${tag}. To publish it:\n\n    git push --follow-tags\n\nGitHub then publishes ghcr.io/<owner>/masna:${tag.slice(1)} (and :latest), writes the release notes, and stages @masna-dev/cli@${tag.slice(1)} on npm.\nThe npm version goes live when you approve it with 2FA: on npmjs.com under Staged Packages, or\nwith npm stage list @masna-dev/cli, then npm stage approve <stage-id>.`);

function fail(message: string): never {
  console.error(`release: ${message}`);
  process.exit(1);
}
