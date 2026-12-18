import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { firstError } from '../src/hosts/ci-error.ts';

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
