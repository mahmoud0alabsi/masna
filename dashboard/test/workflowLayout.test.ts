import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PipelineStage, PipelineStageId, PipelineView } from '@api/types.ts';
import { layoutWorkflow, type Layout, type WorkflowViewMode } from '../lib/workflowLayout.ts';

const AGENT = new Set<PipelineStageId>(['plan', 'build', 'review', 'specialists', 'challenge', 'fix', 'pr-fixes', 'conflicts', 'ci-fixes', 'own-pr-review']);
const EVERY: PipelineStageId[] = ['request', 'plan', 'approve', 'build', 'tests', 'local-ci', 'visual', 'review', 'specialists', 'challenge', 'fix', 'pr', 'pr-fixes', 'conflicts', 'ci-fixes', 'own-pr-review', 'gate', 'merge', 'watch'];

function view(ids: PipelineStageId[] = EVERY, prs: PipelineView['prs'] = 'mine'): PipelineView {
  const stages = ids.map(
    (id): PipelineStage => ({
      id, title: id, path: ['own-pr-review', 'gate', 'merge', 'watch'].includes(id) ? 'both' : 'task', actor: id === 'request' || id === 'approve' ? 'you' : AGENT.has(id) ? 'agent' : 'factory',
      does: '', on: true, off: null, config: [], now: [], stats: { runs: 0, ok: 0, stuck: 0, medianMs: null, costUsd: null, label: '' }, breakdown: [], recent: [],
    }),
  );
  return { project: 'w', repo: 'o/w', days: 30, prs, policyError: null, pipelineOn: true, stages };
}
const LIMITS = { fixRounds: 2, ciFixRounds: 3 };
const draw = (mode: WorkflowViewMode, ids?: PipelineStageId[], room = 1000) => layoutWorkflow(view(ids), mode, LIMITS, room);
const node = (g: Layout, key: string) => g.nodes.find((n) => n.key === key)!;
const has = (g: Layout, key: string) => g.edges.some((e) => e.key === key);
const words = (g: Layout) => g.labels.map((l) => l.text);

function noOverlaps(g: Layout, name: string): void {
  for (const [i, a] of g.nodes.entries()) {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= g.width && a.y + a.h <= g.height, `${name}: ${a.key} is outside`);
    for (const b of g.nodes.slice(i + 1)) {
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${name}: ${a.key} covers ${b.key}`);
    }
  }
}

describe('workflow layout', () => {
  it('no box covers another, in any view, wide or narrow, with any set of steps', () => {
    const sets: Record<string, PipelineStageId[]> = {
      every: EVERY,
      standard: ['request', 'plan', 'approve', 'build', 'tests', 'review', 'fix', 'pr', 'conflicts', 'ci-fixes', 'gate', 'merge', 'watch'],
      plain: ['request', 'plan', 'build', 'pr', 'gate'],
      reviewOnly: ['ci-fixes', 'own-pr-review', 'gate', 'merge', 'watch'],
    };
    for (const [name, ids] of Object.entries(sets))
      for (const mode of ['short', 'detailed', 'all'] as const)
        for (const room of [700, 1600]) noOverlaps(draw(mode, ids, room), `${name} ${mode} ${room}`);
  });

  it('every line starts and ends on a box, however many checks run', () => {
    const onBox = (g: Layout, [x, y]: [number, number]) => g.nodes.some((n) => x >= n.x && x <= n.x + n.w && y >= n.y && y <= n.y + n.h);
    for (let bits = 0; bits < 64; bits++) {
      const checks = (['tests', 'local-ci', 'visual', 'review', 'specialists', 'challenge'] as PipelineStageId[]).filter((_, i) => bits & (1 << i));
      const ids: PipelineStageId[] = ['request', 'plan', 'approve', 'build', ...checks, ...(checks.length ? (['fix'] as const) : []), 'pr', 'pr-fixes', 'gate', 'merge', 'watch'];
      for (const mode of ['short', 'detailed', 'all'] as const)
        for (const room of [700, 2000]) {
          const g = draw(mode, ids, room);
          noOverlaps(g, `${mode} ${checks}`);
          for (const e of g.edges) {
            const name = `${mode} ${room} [${checks}] ${e.key}`;
            assert.ok(onBox(g, e.points[0]), `${name} starts nowhere`);
            // The last resort ends in words, not at a box.
            if (e.key !== 'fix-you') assert.ok(onBox(g, e.points[e.points.length - 1]), `${name} ends nowhere`);
          }
        }
    }
  });

  it('Short: one box for the checks and one for fixing the PR, with both loops', () => {
    const g = draw('short');
    assert.deepEqual(node(g, 'checks').ids, ['tests', 'local-ci', 'visual', 'review', 'specialists', 'challenge']);
    assert.deepEqual(node(g, 'prfix').ids, ['pr-fixes', 'conflicts', 'ci-fixes']);
    for (const e of ['replan', 'checks-fix', 'fix-checks', 'pr-prfix', 'prfix-pr', 'own-gate', 'gate-you', 'you-merge']) assert.ok(has(g, e), e);
    assert.ok(words(g).includes('fails · max 2'));
    assert.ok(!g.nodes.some((n) => n.key === 'request' || n.key === 'revert'));
  });

  it('Short and Detailed take one row when there is room, else two', () => {
    for (const mode of ['short', 'detailed'] as const) {
      const wide = draw(mode, EVERY, 2000);
      assert.equal(node(wide, 'gate').y, node(wide, 'build').y);
      const narrow = draw(mode, EVERY, 800);
      assert.ok(node(narrow, 'gate').y > node(narrow, 'build').y);
      assert.ok(has(narrow, 'to-pr'));
    }
  });

  it('Detailed: each check is a row, and the open PR and a broken main are shown', () => {
    const g = draw('detailed');
    assert.deepEqual(node(g, 'checks').rows!.map((r) => r.id), ['tests', 'local-ci', 'visual', 'review', 'specialists', 'challenge']);
    assert.deepEqual(node(g, 'prfix').rows!.map((r) => r.id), ['pr-fixes', 'conflicts', 'ci-fixes']);
    assert.ok(node(g, 'request'));
    assert.ok(has(g, 'watch-revert'));
    assert.ok(words(g).includes('risky'));
  });

  it('All steps: the checks sit on their own row inside the loop, and a failing CI skips the rest', () => {
    const g = draw('all');
    const ys = ['tests', 'local-ci', 'visual', 'review', 'specialists', 'challenge'].map((k) => node(g, k).y);
    assert.equal(new Set(ys).size, 1);
    assert.ok(ys[0] > node(g, 'build').y && node(g, 'gate').y > ys[0]);
    assert.equal(g.frame!.title, 'Check and fix · up to 2 rounds');
    for (const e of ['checks-fix', 'fix-checks', 'ci-fix', 'fix-you']) assert.ok(has(g, e), e);
    assert.ok(words(g).includes('CI fails: skips the rest'));
  });

  it('draws no loop to a step that does not run', () => {
    for (const mode of ['short', 'detailed', 'all'] as const) {
      const g = draw(mode, ['request', 'plan', 'build', 'tests', 'review', 'pr', 'gate', 'merge']);
      assert.deepEqual(g.edges.filter((e) => e.tone !== 'flow'), [], mode);
    }
    assert.ok(!has(draw('all', EVERY.filter((s) => s !== 'local-ci')), 'ci-fix'));
    const manual = view();
    manual.stages.find((s) => s.id === 'merge')!.actor = 'you';
    assert.ok(!has(layoutWorkflow(manual, 'detailed', LIMITS, 1000), 'gate-you'), 'you merge yourself: no side path');
  });

  it('with no task path your own PRs start the line', () => {
    const g = draw('detailed', ['ci-fixes', 'own-pr-review', 'gate', 'merge', 'watch']);
    assert.ok(node(g, 'byhand').x < node(g, 'own-pr-review').x && node(g, 'own-pr-review').x < node(g, 'gate').x);
    assert.ok(has(g, 'own-pr-review-prfix'));
    assert.equal(layoutWorkflow(view(EVERY, 'all'), 'short', LIMITS, 1000).nodes.find((n) => n.key === 'byhand')!.title, 'Every PR');
  });
});
