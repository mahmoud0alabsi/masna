import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { reviewDiff } from '../src/agents/review-diff.ts';

const file = (name: string, body = '+x', extra = '') => `diff --git a/${name} b/${name}\n${extra}--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n${body}\n`;

describe('the diff a reviewer reads', () => {
  it('leaves lock files out, and names them', () => {
    const out = reviewDiff(file('src/a.ts') + file('package-lock.json', '+"left-pad"') + file('api/poetry.lock', '+y'));
    assert.match(out, /a\/src\/a\.ts/);
    assert.doesNotMatch(out, /left-pad|diff --git a\/api\/poetry\.lock/);
    assert.match(out, /Lock files left out of the diff: package-lock\.json, api\/poetry\.lock/);
  });
  it('keeps whole files while they fit, and names every one that was cut', () => {
    const out = reviewDiff(file('a.ts', `+${'a'.repeat(50)}`) + file('big.ts', `+${'b'.repeat(500)}`) + file('c.ts', '+c') + file('gone.ts', `-${'g'.repeat(500)}`, 'deleted file mode 100644\n'), 300);
    assert.match(out, /a\/a\.ts/);
    assert.match(out, /a\/c\.ts/, 'a small file after a big one still fits');
    assert.doesNotMatch(out, /bbbb|gggg/);
    assert.match(out, /Not in the diff, it is too large[^\n]*:\n- big\.ts\n- gone\.ts \(deleted\)/);
  });
  it('shows the start of a single file that is larger than the limit, and says so', () => {
    const out = reviewDiff(file('huge.ts', `+${'h'.repeat(900)}`), 300);
    assert.match(out, /hhhh/);
    assert.match(out, /- huge\.ts \(only the start is shown\)/);
  });
  it('leaves a small diff as it is', () => {
    assert.equal(reviewDiff(file('a.ts')), file('a.ts'));
  });
});
