import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildHistory } from '../src/api/history.ts';
import { settleRuns } from '../src/tasks/runs.ts';
import type { AgentRun, Task } from '../src/tasks/types.ts';

const run = (id: number, o: Partial<AgentRun> = {}): AgentRun => ({
  id, taskId: 5, role: 'visual', runner: 'docker', startedAt: `2026-12-12T10:0${id}:00.000Z`, endedAt: null, exitCode: null, ok: false, summary: '', usage: null, transcriptPath: null, ...o,
});

describe('runs that never ended', () => {
  it('counts one as stopped once a later run of the task has started', () => {
    const [first, second] = settleRuns([run(1), run(2)]);
    assert.equal(first.stopped, true);
    assert.equal(first.endedAt, second.startedAt);
    assert.equal(second.stopped, undefined);
    assert.equal(second.endedAt, null);
  });

  it('leaves another task’s runs out of it', () => {
    assert.equal(settleRuns([run(1), run(2, { taskId: 6 })])[0].endedAt, null);
  });

  it('says so on the timeline, not that it is still running', () => {
    const task = { id: 5, state: 'pr_open', prNumber: 1, updatedAt: '2026-12-12T11:00:00.000Z', findings: [] } as unknown as Task;
    const steps = buildHistory(task, [], settleRuns([run(1), run(2, { endedAt: '2026-12-12T10:03:00.000Z', ok: true, exitCode: 0 })]), null);
    const stopped = steps.find((s) => s.text === 'Visual check stopped before it finished');
    assert.ok(stopped);
    assert.equal(stopped.durationMs, undefined);
    assert.equal(steps.filter((s) => s.kind === 'now' && !s.current).length, 0);
  });
});
