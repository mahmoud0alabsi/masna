import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { compareVersions, parseRelease } from '../src/release-notes.ts';
import { datedNotes, draftNotes } from '../scripts/release-draft.ts';
import { initSeen, markSeen, readReleases, releasesView } from '../src/releases.ts';

const notes = (title: string) => `---\ndate: 2026-12-29\ntitle: ${title}\n---\n\n## New\n- One thing\n  on two lines.\n- A \`code\` thing.\n\n## Fixed\n`;

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'masna-rel-'));
  for (const v of ['0.6.0', '0.7.1', '0.7.2', '0.10.0']) fs.writeFileSync(path.join(dir, `${v}.md`), notes(v));
  fs.writeFileSync(path.join(dir, 'next.md'), notes('not yet'));
  return { dir, home: fs.mkdtempSync(path.join(os.tmpdir(), 'masna-home-')) };
}
const versions = (rs: { version: string }[]) => rs.map((r) => r.version);

describe('release notes', () => {
  it('reads the date, title and lists, and drops an empty section', () => {
    assert.deepEqual(parseRelease('0.7.2', notes('Faster')), { version: '0.7.2', date: '2026-12-29', title: 'Faster', sections: [{ heading: 'New', items: ['One thing on two lines.', 'A `code` thing.'] }] });
  });

  it('orders versions by number and ignores the image suffix', () => {
    assert.equal(compareVersions('0.10.0', '0.9.1'), 1);
    assert.equal(compareVersions('0.7.2+abc123', '0.7.2'), 0);
  });

  it('lists releases up to this version, newest first, without next.md', () => {
    const { dir } = setup();
    assert.deepEqual(versions(readReleases('0.7.2', dir)), ['0.7.2', '0.7.1', '0.6.0']);
  });

  it('shows nothing as new on a first install', () => {
    const { dir, home } = setup();
    initSeen(home, 0, '0.7.2');
    assert.deepEqual(releasesView(home, '0.7.2', dir).unseen, []);
    assert.equal(releasesView(home, '0.7.2', dir).latest?.version, '0.7.2');
  });

  it('shows the current release to someone who had Masna before', () => {
    const { dir, home } = setup();
    initSeen(home, 2, '0.7.2');
    assert.deepEqual(versions(releasesView(home, '0.7.2', dir).unseen), ['0.7.2']);
  });

  it('shows every release since the last one seen, then none once seen', () => {
    const { dir, home } = setup();
    markSeen(home, '0.6.0');
    initSeen(home, 1, '0.10.0');
    assert.deepEqual(versions(releasesView(home, '0.10.0', dir).unseen), ['0.10.0', '0.7.2', '0.7.1']);
    markSeen(home, '0.10.0');
    assert.deepEqual(releasesView(home, '0.10.0', dir).unseen, []);
  });

  it('has notes for the version being shipped', () => {
    const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    const latest = readReleases(version)[0];
    assert.equal(latest.version, version);
    for (const r of readReleases(version)) assert.ok(r.date && r.title && r.sections.length, `releases/${r.version}.md`);
  });
});

describe('npm run release notes', () => {
  it('drafts from feat and fix commits only', () => {
    assert.equal(draftNotes(['feat: add a thing (#4)', 'fix(linear): a bug', 'chore: tidy']), '---\ntitle: \n---\n\n## New\n- Add a thing.\n\n## Fixed\n- A bug.\n');
  });
  it('dates the notes it releases', () => {
    assert.equal(parseRelease('0.8.0', datedNotes('---\ntitle: T\n---\n## New\n- a\n', '2027-01-02')).date, '2027-01-02');
  });
});
