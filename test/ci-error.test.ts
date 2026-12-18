import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { firstError, logTail } from '../src/hosts/ci-error.ts';

const log = [
  '2026-12-18T11:11:16.1Z ##[group]Run actions/checkout@v4',
  '2026-12-18T11:11:16.2Z with: error-free',
  '2026-12-18T11:11:16.3Z ##[endgroup]',
  '2026-12-18T11:11:20.1Z ##[group]Run npm ci',
  '2026-12-18T11:11:20.2Z \u001b[36;1mnpm ci\u001b[0m',
  '2026-12-18T11:11:20.3Z ##[endgroup]',
  '2026-12-18T11:11:21.8Z npm error code EUSAGE',
  '2026-12-18T11:11:21.8Z npm error',
  '2026-12-18T11:11:21.8Z npm error `npm ci` can only install packages when your package.json and package-lock.json are in sync.',
  '2026-12-18T11:11:21.8Z npm error',
  '2026-12-18T11:11:21.8Z npm error Missing: date-fns@4.4.0 from lock file',
  '2026-12-18T11:11:21.8Z npm error Usage:',
  '2026-12-18T11:11:22.0Z ##[error]Process completed with exit code 1.',
  '2026-12-18T11:11:22.1Z ##[group]Run actions/cache@v4 (post)',
  '2026-12-18T11:11:22.2Z some other error here that is long',
].join('\n');

describe('firstError', () => {
  it('finds the reason in the failing step, skipping codes and exit lines', () => {
    assert.equal(
      firstError(log, 'npm ci'),
      '`npm ci` can only install packages when your package.json and package-lock.json are in sync. Missing: date-fns@4.4.0 from lock file',
    );
  });
  it('reads the whole log when the step is unknown, and caps the length', () => {
    const e = firstError(log, undefined, 40)!;
    assert.ok(e.startsWith('with: error-free') || e.startsWith('`npm ci` can only'));
    assert.equal(e.length, 40);
  });
  it('returns null when nothing useful is there', () => {
    assert.equal(firstError('2026-12-18T11:11:22.0Z ##[error]Process completed with exit code 1.'), null);
  });
});

describe('logTail', () => {
  it('gives the failed step only, without timestamps or colours', () => {
    const out = logTail(log, 'Run npm ci', 50);
    assert.match(out, /^npm ci\nnpm error code EUSAGE/);
    assert.match(out, /Missing: date-fns@4\.4\.0 from lock file/);
    assert.doesNotMatch(out, /actions\/cache|2026-12-18T/);
  });

  it('keeps the start and the end of a long step', () => {
    const long = ['##[group]Run npm ci', '##[endgroup]', 'npm error Missing: x', ...Array.from({ length: 300 }, (_, i) => `usage line ${i}`)].join('\n');
    const out = logTail(long, 'Run npm ci', 30).split('\n');
    assert.equal(out.length, 31);
    assert.equal(out[0], 'npm error Missing: x');
    assert.match(out[10], /lines left out/);
    assert.equal(out.at(-1), 'usage line 299');
  });
});
