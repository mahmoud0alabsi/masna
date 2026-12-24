import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { lensesFor } from '../src/tasks/lenses.ts';
import { parsePolicy, PolicyError } from '../src/policy.ts';

const policy = parsePolicy(`version: 1
default_tier: medium
rules:
  - { name: docs, paths: ["docs/**"], tier: low }
  - { name: auth, paths: ["src/auth/**"], tier: high }
size_limits:
  medium: { max_lines: 100 }
review_lenses:
  custom:
    database: Check every migration can be rolled back.
  by_tier:
    high: [security, edge-cases]
    medium: [edge-cases]
  by_path:
    "db/**": [database, security]
`);
const names = (files: string[], lines = 5) => lensesFor(policy, files, lines).map((l) => l.name);

describe('review lenses', () => {
  it('picks specialists by the risk tier of what changed', () => {
    assert.deepEqual(names(['docs/a.md']), []);
    assert.deepEqual(names(['src/app.ts']), ['Edge cases']);
    assert.deepEqual(names(['src/auth/login.ts', 'docs/a.md']), ['Security', 'Edge cases']);
  });

  it('treats a change too big for its tier as the next tier up', () => {
    assert.deepEqual(names(['src/app.ts'], 500), ['Security', 'Edge cases']);
  });

  it('adds specialists by path, each one once, your own included', () => {
    const picked = lensesFor(policy, ['db/001.sql'], 5);
    assert.deepEqual(picked.map((l) => l.name), ['Edge cases', 'database', 'Security']);
    assert.equal(picked[1].focus, 'Check every migration can be rolled back.');
  });

  it('adds the workflow\'s specialists for that risk level on top, and never takes one away', () => {
    const added = { high: ['tests', 'a11y'], low: ['ux'], custom: { a11y: 'keyboard use' } };
    assert.deepEqual(lensesFor(policy, ['src/auth/a.ts'], 5, added).map((l) => l.name), ['Security', 'Edge cases', 'Tests', 'a11y']);
    assert.deepEqual(lensesFor(policy, ['docs/a.md'], 5, added).map((l) => l.name), ['UX']);
    assert.deepEqual(lensesFor(policy, ['src/app.ts'], 5, {}).map((l) => l.name), ['Edge cases']);
    assert.equal(lensesFor(policy, ['src/auth/a.ts'], 5, added)[3].focus, 'keyboard use');
  });

  it('keeps the policy\'s own words when the workflow reuses one of its names', () => {
    const picked = lensesFor(policy, ['db/001.sql'], 5, { medium: ['database'], custom: { database: 'anything goes' } });
    assert.deepEqual(picked.map((l) => [l.name, l.focus]).filter(([n]) => n === 'database'), [['database', 'Check every migration can be rolled back.']]);
  });

  it('asks for none when the policy has no block', () => {
    assert.deepEqual(lensesFor(parsePolicy('version: 1\n'), ['src/auth/a.ts'], 5), []);
  });

  it('refuses a specialist it does not know, and a block it cannot read', () => {
    for (const bad of [
      'by_tier: { high: [secuirty] }', 'by_tier: { huge: [security] }', 'by_path: { "a/**": nope }',
      'custom: { security: mine }', 'custom: { x: "" }', 'by_tiers: {}',
    ]) assert.throws(() => parsePolicy(`version: 1\nreview_lenses:\n  ${bad}\n`), PolicyError, bad);
  });
});
