import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { applyProbe, applyVerdicts, parseProbe } from '../src/tasks/probes.ts';
import { parseProbeVerdicts, reviewPrompt } from '../src/agents/prompts.ts';
import { checkSetting, resolveWorkflow, workflowHash } from '../src/workflow/workflow.ts';

const repo = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-probe-'));
  fs.writeFileSync(path.join(dir, 'a.py'), 'def ok():\n    return True\n');
  return dir;
};

describe("a reviewer's probe", () => {
  it('adds a new test file and breaks code by replacing text that occurs once', () => {
    const dir = repo();
    assert.equal(applyProbe(dir, { files: [{ path: 'tests/test_p.py', content: 'x' }], edits: [{ path: 'a.py', find: 'True', replace: 'False' }] }), null);
    assert.match(fs.readFileSync(path.join(dir, 'a.py'), 'utf8'), /False/);
    assert.ok(fs.existsSync(path.join(dir, 'tests/test_p.py')));
  });

  it('never writes outside the copy, over a file, or through a symlink', () => {
    const dir = repo();
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-out-'));
    fs.symlinkSync(out, path.join(dir, 'link'));
    fs.symlinkSync(path.join(out, 'gone'), path.join(dir, 'dangling'));
    for (const p of ['../x', '/tmp/x', '.git/config', 'link/x', 'dangling', 'a.py', 'a//b']) {
      assert.match(applyProbe(dir, { files: [{ path: p, content: 'x' }], edits: [] })!, /path|exists/, p);
    }
    assert.deepEqual(fs.readdirSync(out), []);
    assert.match(applyProbe(dir, { files: [], edits: [{ path: 'a.py', find: 'e', replace: '' }] })!, /times/);
  });

  it('is read from a finding only when it can run', () => {
    assert.equal(parseProbe({ files: [{ path: 'a' }] }), null);
    assert.equal(parseProbe(undefined), null);
    assert.equal(parseProbe({ edits: [{ path: 'a', find: 'b', replace: '' }] })!.edits.length, 1);
  });

  it('confirms, raises or drops a finding by the verdicts', () => {
    const findings = [{ severity: 'minor', priority: 3, message: 'a' }, { severity: 'blocking', priority: 4, message: 'b' }, { severity: 'minor', priority: 2, message: 'c' }] as const;
    const list = findings.map((f) => ({ ...f }));
    const runs = [list[0], list[1]].map((finding) => ({ finding, passed: false, output: '' }));
    const r = applyVerdicts(list, runs, parseProbeVerdicts('```json\n{"verdicts":[{"finding":1,"verdict":"confirm","severity":"P4"},{"finding":2,"verdict":"drop"},{"finding":9,"verdict":"drop"}]}\n```', 2));
    assert.deepEqual(r.findings.map((f) => [f.message, f.priority, f.severity]), [['a', 4, 'blocking'], ['c', 2, 'minor']]);
    assert.deepEqual([r.confirmed, r.dropped], [1, 1]);
  });

  it('is asked for only when the tests can run', () => {
    const t = { title: 'x', body: '', plan: null, reviseNotes: null } as any;
    assert.doesNotMatch(reviewPrompt(t, '', { ok: true, output: '' }), /"probe"/);
    assert.match(reviewPrompt(t, '', { ok: true, output: '' }, [], [], undefined, '', undefined, 5), /add "probe" to it[\s\S]*At most 5,/);
  });
});

describe('the reviewer tests setting', () => {
  it('is 0 to 10, 3 by default, and leaves the hash of a workflow that did not change it', () => {
    const std = resolveWorkflow(undefined);
    assert.equal(std.settings.reviewTests, 3);
    const { reviewTests: _, ...before } = std.settings;
    assert.equal(std.hash, resolveWorkflow({ preset: 'standard', overrides: before }).hash);
    assert.notEqual(resolveWorkflow({ preset: 'standard', overrides: { reviewTests: 5 } }).hash, std.hash);
    assert.equal(checkSetting('reviewTests', '0'), 0);
    assert.throws(() => checkSetting('reviewTests', 11), /review_tests must be a whole number from 0 to 10/);
  });
});
