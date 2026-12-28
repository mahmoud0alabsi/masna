import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { UsageAgent } from '@api/types.ts';
import { agentName, chipAgents, limitNotice, pace, span, tightest, tone, weekDays, windowState } from '../lib/usage.ts';

const NOW = Date.parse('2026-12-28T20:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const H = 3600_000;
const five = (used: number, leftH: number) => ({ window: '5h' as const, used, resetsAt: iso(NOW + leftH * H) });
const week = (used: number, leftH: number) => ({ window: 'week' as const, used, resetsAt: iso(NOW + leftH * H) });
const agent = (over: Partial<UsageAgent>): UsageAgent => ({ id: 'claude-code', plan: 'subscription', readAt: iso(NOW - 60_000), windows: [], history: [], week: { runs: 0, usd: 0 }, ...over });

describe('a plan window', () => {
  it('says what is used, how much of its time has gone and how long is left', () => {
    const s = windowState(five(12, 4), NOW);
    assert.deepEqual([s.used, s.left, s.gone, s.resetsIn], [12, 88, 20, '4h 0m']);
  });

  it('shows no number after its reset, because the last one is from the window before', () => {
    const s = windowState(five(90, -1), NOW);
    assert.deepEqual([s.used, s.left, s.resetsIn], [null, null, null]);
  });

  it('writes a span in days and hours, or hours and minutes', () => {
    assert.equal(span(104 * H), '4d 8h');
    assert.equal(span(84 * 60_000), '1h 24m');
    assert.equal(span(9 * 60_000), '9m');
  });

  it('projects the pace only once enough of the window has gone', () => {
    assert.deepEqual(pace(windowState(five(12, 4), NOW)), { kind: 'early' });
    assert.deepEqual(pace(windowState(week(29, 104), NOW)), { kind: 'fits', at: 76 });
    assert.deepEqual(pace(windowState(week(82, 104), NOW)), { kind: 'runs-out' });
    assert.deepEqual(pace(windowState(five(100, 1), NOW)), { kind: 'used-up' });
    assert.equal(pace(windowState(five(9, -1), NOW)), null);
  });

  it('turns amber at 75 percent and red when nothing is left', () => {
    assert.deepEqual([tone(74), tone(75), tone(100), tone(null)], ['ok', 'warn', 'bad', 'ok']);
  });
});

describe('the header pill', () => {
  it('has one gauge per agent with a plan, showing its fuller window', () => {
    const got = chipAgents([agent({ windows: [five(12, 4), week(29, 104)] }), agent({ id: 'codex', plan: 'api-key' }), agent({ windows: [] })], NOW);
    assert.deepEqual(got.map((c) => [c.id, c.used]), [['claude-code', 29]]);
  });

  it('says when a used-up agent is back, and keeps the other agent out of the way on a phone', () => {
    const full = agent({ windows: [five(100, 1), week(64, 104)] });
    const other = agent({ id: 'codex', windows: [five(8, 3)] });
    const got = chipAgents([other, full], NOW);
    assert.equal(got[1]!.backAt, full.windows[0]!.resetsAt);
    assert.equal(tightest(got), 'claude-code');
  });
});

describe('words around the numbers', () => {
  it('names the agents', () => {
    assert.deepEqual(['claude-code', 'codex', 'opencode'].map((id) => agentName(id as UsageAgent['id'])), ['Claude Code', 'Codex', 'OpenCode']);
  });

  it('says which limit is used up, and nothing while there is room', () => {
    assert.equal(limitNotice([agent({ windows: [five(40, 4)] })], NOW), null);
    const n = limitNotice([agent({ windows: [five(100, 1), week(100, 50)] })], NOW)!;
    // The later reset is the one that matters: both have to be over.
    assert.deepEqual(n, { name: 'Claude Code', window: 'weekly', until: iso(NOW + 50 * H) });
  });

  it('labels the seven days of a window from the day it started', () => {
    // Resets on Saturday 2 January, so it began on Saturday 26 December.
    assert.deepEqual(weekDays('2027-01-02T12:00:00Z', 'UTC'), ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
  });
});
