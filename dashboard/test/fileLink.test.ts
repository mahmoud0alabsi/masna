import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { fileDiffLink, lineTotals, sha256Hex } from '../lib/fileLink.ts';

describe('a file’s place in the diff on GitHub', () => {
  it('hashes a path the way GitHub does', () => {
    for (const s of ['', 'abc', 'src/components/TransferForm.tsx', 'docs/ünï côdé.md', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'y'.repeat(200)]) {
      assert.equal(sha256Hex(s), createHash('sha256').update(s).digest('hex'), s.slice(0, 20));
    }
  });

  it('links to the file in the PR’s diff, or nowhere without the PR’s address', () => {
    assert.equal(fileDiffLink('https://github.com/me/app/pull/3', 'abc'), 'https://github.com/me/app/pull/3/files#diff-ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    assert.equal(fileDiffLink(null, 'abc'), null);
  });

  it('adds up the lines', () => {
    assert.deepEqual(lineTotals([{ additions: 3, deletions: 1 }, { additions: 10, deletions: 0 }]), { added: 13, removed: 1 });
  });
});
