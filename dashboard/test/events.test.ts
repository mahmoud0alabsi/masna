import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { describeEvent, eventLabel } from '../lib/events.ts';

/** Shaped like an internal name: "task.local_ci" or "local_ci". */
const RAW = /\b[a-z]+[._][a-z_]+\b/;
/** The internal name with spaces for its dots and underscores ("task local ci"), which reads no better. */
const spaced = (t: string) => t.replaceAll(/[._]/g, ' ');

/** Every event type the engine can record, read from its source so a new one cannot be missed. */
function engineTypes(): string[] {
  const root = path.join(import.meta.dirname, '..', '..', 'src');
  const found = new Set<string>();
  const walk = (dir: string) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, f.name);
      if (f.isDirectory()) walk(full);
      else if (f.name.endsWith('.ts'))
        for (const m of fs.readFileSync(full, 'utf8').matchAll(/'((?:task|enforce|revert|config|branch|github_app|gate|pr|report)\.[a-z_]+)'/g)) found.add(m[1]);
    }
  };
  walk(root);
  // Not events: a file name, and a config key.
  for (const not of ['report.json', 'config.yml']) found.delete(not);
  // The merge watcher records its status as the event name.
  for (const s of ['watching', 'rerun_requested', 'reverting', 'revert_open', 'reverted', 'reported', 'skipped', 'unconfirmed', 'clean']) found.add(`revert.${s}`);
  return [...found].sort();
}

describe('ledger events in plain words', () => {
  it('labels events plainly and never falls back to the internal name', () => {
    assert.equal(eventLabel('gate.decision'), 'Gate decided');
    assert.equal(eventLabel('enforce.merged'), 'Merged by Masna');
    assert.equal(eventLabel('task.local_ci'), 'CI run locally');
    assert.equal(eventLabel('task.debated'), 'Review challenged');
    assert.equal(eventLabel('task.brand_new'), 'Task updated');
    assert.equal(eventLabel('something.new'), 'Something was recorded');
  });

  it('has its own label and sentence for every event the engine records', () => {
    const types = engineTypes();
    assert.ok(types.length > 80, `found only ${types.length} event types`);
    for (const t of types) {
      const fallback = describeEvent('task.brand_new', {}).text;
      const d = describeEvent(t, { pr: 3, task: 2, by: 'me@x.com', tier: 'low', round: 1, of: 3, files: 2 });
      assert.ok(!RAW.test(eventLabel(t)), `${t} label: ${eventLabel(t)}`);
      assert.ok(!RAW.test(d.text), `${t} sentence: ${d.text}`);
      assert.ok(!t.includes('_') || !d.text.toLowerCase().includes(spaced(t)), `${t} shows its internal name: ${d.text}`);
      assert.ok(!/factory/i.test(`${eventLabel(t)} ${d.text} ${d.name}`), `${t} says factory`);
      if (t.startsWith('task.')) assert.notEqual(d.text, fallback, `${t} has no sentence of its own`);
      assert.notEqual(eventLabel(t), 'Something was recorded', `${t} has no label`);
    }
  });

  it('says who did it and what, the way History shows it', () => {
    const line = (type: string, payload: object, me: string | null = 'me@x.com') => {
      const d = describeEvent(type, payload, me);
      return `${d.name}: ${d.text}`;
    };
    assert.equal(line('gate.decision', { pr: 31, verdict: 'needs_human', final_tier: 'high' }), 'Masna: The gate judged PR #31: needs you, high risk');
    assert.equal(line('task.pr_opened', { task: 17, pr: 31 }), 'Masna: Opened PR #31');
    assert.equal(line('task.debated', { task: 17, challenger: 'claude-code', agreed: 12, downgraded: 7, contested: 0 }), 'Challenger: Went through the review: 12 agreed, 7 downgraded');
    assert.equal(line('task.built', { task: 17, files: 25 }), 'Build agent: Built the change, 25 files');
    assert.equal(line('task.approved', { task: 17, by: 'me@x.com', via: 'dashboard' }), 'You: Approved the plan');
    assert.equal(line('task.approved', { task: 17, via: 'workflow' }), 'Masna: Started the build: this workflow asks for no plan approval');
    assert.equal(line('revert.clean', { pr: 30 }), 'Masna: Main stayed green after PR #30 merged');
    assert.equal(line('task.local_ci', { task: 17, note: null, jobs: [{ name: 'check', ok: true }] }), 'Masna: Ran your CI on this computer: it passed');
    assert.equal(line('task.local_ci', { task: 17, jobs: [{ name: 'check', ok: false }, { name: 'lint', ok: true }] }), 'Masna: Ran your CI on this computer: check failed');
    assert.equal(line('task.local_ci', { task: 17, note: 'Docker is not running', jobs: [] }), 'Masna: Could not run your CI on this computer: Docker is not running');
    assert.equal(line('enforce.merged', { pr: 30, approved_by: 'me@x.com' }), 'Masna: Merged PR #30 after your approval');
    assert.equal(line('enforce.merged', { pr: 4, auto: true }), 'Masna: Merged PR #4 by your rules, without you');
    assert.equal(line('enforce.tier_on', { tier: 'low', by: 'ann' }), 'ann: Switched auto-merge on for low risk');
    assert.equal(line('config.changed', { by: 'me@x.com', fields: ['enforce', 'linear'] }), 'You: Changed the auto-merge settings and the Linear settings');
    assert.equal(line('config.changed', { by: 'me@x.com', fields: ['some_new_field'] }), 'You: Changed some new field');
    assert.equal(line('pr.outcome', { prNumber: 30, state: 'merged' }), 'GitHub: PR #30 was merged');
    assert.equal(line('task.created', { task: 3, source: 'linear', linear: 'PER-2', title: 'Add CSV import' }), 'Linear: A new task came in from PER-2: “Add CSV import”');
  });

  it('carries the task and pull request, marks good news and bookkeeping', () => {
    const done = describeEvent('task.done', { task: 3, pr: 17, by: 'github' });
    assert.deepEqual([done.task, done.pr, done.good, done.kind, done.who], [3, 17, true, 'tasks', 'masna']);
    assert.equal(describeEvent('task.unprotected_push', { taskId: 9 }).task, 9);
    assert.equal(describeEvent('pr.outcome', { prNumber: 4, state: 'closed' }).pr, 4);
    for (const t of ['report.posted', 'revert.watching', 'task.planning', 'task.building', 'task.synced', 'task.linked', 'task.reviewing']) assert.equal(describeEvent(t, {}).quiet, true, t);
    assert.equal(describeEvent('task.built', {}).quiet, undefined);
  });

  it('gives an unknown event a sentence about its family, never its name', () => {
    assert.deepEqual(describeEvent('task.something_new', { task: 4 }), { who: 'masna', name: 'Masna', text: 'Task updated', kind: 'tasks', task: 4, pr: null });
    assert.equal(describeEvent('weird.thing', {}).text, 'Something was recorded');
  });
});
