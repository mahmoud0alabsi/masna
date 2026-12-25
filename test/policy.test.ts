import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluateDeterministic, parsePolicy, PolicyError } from '../src/policy.ts';
import { examplePolicyText, file, pr } from './helpers.ts';

const policy = parsePolicy(examplePolicyText);

describe('policy parsing', () => {
  it('parses the example policy', () => {
    assert.equal(policy.defaultTier, 'high');
    assert.equal(policy.autoMerge.low, 'auto');
    assert.equal(policy.autoMerge.medium, 'human');
  });

  it('requires version 1', () => {
    assert.throws(() => parsePolicy('rules: []'), PolicyError);
  });

  it('rejects auto-merging the high tier', () => {
    assert.throws(() => parsePolicy('version: 1\nauto_merge: { high: auto }'), /high must be human/);
  });

  it('rejects unknown tiers', () => {
    assert.throws(() => parsePolicy('version: 1\nrules: [{name: x, paths: ["a"], tier: tiny}]'), /tier must be/);
  });

  it('defaults to strict when keys are missing', () => {
    const p = parsePolicy('version: 1');
    assert.equal(p.defaultTier, 'high');
    assert.equal(p.autoMerge.low, 'human');
    assert.equal(p.requireChecks, true);
  });
});

describe('deterministic evaluation', () => {
  it('docs-only PR is low', () => {
    const r = evaluateDeterministic(policy, pr([file('docs/guide.md'), file('README.md')]));
    assert.equal(r.tier, 'low');
    assert.deepEqual(r.tripwires, []);
  });

  it('tests inside src stay low thanks to exclude', () => {
    const r = evaluateDeterministic(policy, pr([file('src/lib/date.test.ts')]));
    assert.equal(r.tier, 'low');
  });

  it('strictest file wins across the PR', () => {
    const r = evaluateDeterministic(policy, pr([file('docs/a.md'), file('src/lib/date.ts')]));
    assert.equal(r.tier, 'medium');
  });

  it('unmatched files get the default tier', () => {
    const r = evaluateDeterministic(policy, pr([file('weird/thing.bin')]));
    assert.equal(r.tier, 'high');
    assert.match(r.reasons.join(' '), /no rule matched/);
  });

  it('size limits escalate a low PR', () => {
    const r = evaluateDeterministic(policy, pr([file('docs/big.md', 300, 0)]));
    assert.equal(r.tier, 'medium');
    assert.match(r.reasons.join(' '), /size escalation low→medium/);
  });

  it('size limits can escalate twice', () => {
    const r = evaluateDeterministic(policy, pr([file('docs/huge.md', 900, 0)]));
    assert.equal(r.tier, 'high');
  });

  it('policy tripwires force high', () => {
    const r = evaluateDeterministic(policy, pr([file('docs/a.md'), file('prisma/migrations/001/migration.sql')]));
    assert.equal(r.tier, 'high');
    assert.ok(r.tripwires.some((t) => t.tripwire === 'database'));
  });

  it('built-in tripwires protect review controls and agent instructions', () => {
    for (const p of ['.masna/policy.yml', '.github/workflows/ci.yml', 'CODEOWNERS', 'AGENTS.md', 'packages/x/CLAUDE.md', 'MASNA.md']) {
      const r = evaluateDeterministic(policy, pr([file(p)]));
      assert.equal(r.tier, 'high', p);
      assert.ok(r.tripwires.length > 0, p);
    }
  });

  it('renames are checked against the old path too', () => {
    // Moving a migration out of the migrations folder must still trip the wire.
    const r = evaluateDeterministic(policy, pr([file('docs/old.sql.md', 1, 0, 'db/migrations/001.sql')]));
    assert.ok(r.tripwires.some((t) => t.tripwire === 'database'));
  });

  it('a PR with no files falls back to the default tier', () => {
    assert.equal(evaluateDeterministic(policy, pr([])).tier, 'high');
  });
});

describe('policy: proof screenshots', () => {
  it('reads the screenshot settings with defaults', () => {
    const p = parsePolicy('version: 1\nproof:\n  screenshots:\n    ui_paths: ["src/app/**"]\n    start_command: npm run dev\n    port: 3000\n');
    assert.deepEqual(p.proof.screenshots, {
      uiPaths: ['src/app/**'], startCommand: 'npm run dev', port: 3000, readyPath: '/',
      image: 'mcr.microsoft.com/playwright:v1.55.0-noble', timeoutSeconds: 300,
    });
  });
  it('names the missing key, and no proof block means none', () => {
    assert.throws(() => parsePolicy('version: 1\nproof:\n  screenshots:\n    ui_paths: ["a/**"]\n    port: 3000\n'), /start_command/);
    assert.throws(() => parsePolicy('version: 1\nproof:\n  screenshots:\n    ui_paths: ["a/**"]\n    start_command: x\n    port: 70000\n'), /port/);
    assert.deepEqual(parsePolicy('version: 1\n').proof, {});
  });
});
