import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseUsage, planReader } from '../src/limits-live.ts';

const NOW = Date.parse('2026-12-29T14:00:00Z');
// What `claude -p /usage` prints with TZ=UTC, taken from a real run.
const TEXT = `You are currently using your subscription to power your Claude Code usage

Current session: 17% used · resets Dec 29 at 2:30pm (UTC)
Current week (all models): 36% used · resets Jan 2, 2027 at 2am (UTC)
Current week (Fable): 34% used · resets Jan 2, 2027 at 2am (UTC)
`;

describe('the plan as Claude Code reports it', () => {
  it('reads both windows, leaving out the per-model week', () => {
    assert.deepEqual(parseUsage(TEXT, NOW), [
      { window: '5h', used: 17, resetsAt: '2026-12-29T14:30:00.000Z' },
      { window: 'week', used: 36, resetsAt: '2027-01-02T02:00:00.000Z' },
    ]);
  });

  it('reads a time without a date as the next one', () => {
    assert.equal(parseUsage('Current session: 1% used · resets 12:30am (UTC)', NOW)[0]?.resetsAt, '2026-12-30T00:30:00.000Z');
  });

  it('reads nothing from text it does not know', () => {
    assert.deepEqual(parseUsage('Current session: a lot', NOW), []);
    assert.deepEqual(parseUsage('', NOW), []);
  });

  it('asks at most once a minute and keeps the last answer when one fails', async () => {
    let now = NOW;
    let calls = 0;
    const read = planReader(async () => (++calls === 1 ? TEXT : null), () => now);
    const [a, b] = await Promise.all([read(), read()]);
    assert.equal(calls, 1);
    assert.equal(a, b);
    now += 30_000;
    await read();
    assert.equal(calls, 1);
    now += 30_000;
    assert.equal((await read())?.at, a?.at);
    assert.equal(calls, 2);
  });
});
