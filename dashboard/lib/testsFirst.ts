import type { TaskTests } from '@api/types.ts';

/** One or two sentences saying where the tests written first stand. Pure, so it is unit-tested. */
export function testsSummary(t: Pick<TaskTests, 'phase' | 'red' | 'note'>): string {
  if (t.phase === 'skipped') return t.note ? `None were written: ${t.note}` : 'None were written.';
  const red =
    t.red === 'failed' ? 'They failed on the old code, as new tests should.'
      : t.red === 'passed' ? 'They already passed on the old code.'
        : t.red === 'unverified' ? 'Not checked on the old code, because the tests already failed there.'
          : '';
  const lock = t.phase === 'locked' ? 'Locked: the agents cannot change them.' : 'Not locked yet.';
  return [red, lock].filter(Boolean).join(' ');
}
