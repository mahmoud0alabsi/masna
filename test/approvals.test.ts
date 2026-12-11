import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parsePolicy } from '../src/policy.ts';
import { checkApproval, requiredApprovers, resolveActor } from '../src/tasks/approvals.ts';

const policy = parsePolicy(`version: 1
people:
  sara: { github: sara-x, linear: Sara@Example.com }
  omar: { github: omar-x, linear: omar@example.com }
approvals:
  - paths: ["src/auth/**"]
    approvers: [sara]
  - paths: ["migrations/**", "src/auth/**"]
    approvers: [omar]
`);

describe('approvals', () => {
  it('lists the approvers of every matching rule', () => {
    assert.deepEqual(requiredApprovers(policy, ['src/auth/login.ts']), ['sara', 'omar']);
    assert.deepEqual(requiredApprovers(policy, ['migrations/001.sql']), ['omar']);
    assert.equal(requiredApprovers(policy, ['README.md']), null);
  });

  it('matches people by Linear email, case-insensitively', () => {
    assert.equal(resolveActor(policy, { linearEmail: 'sara@example.com' }), 'sara');
    assert.equal(resolveActor(policy, { email: 'nobody@example.com' }), null);
  });

  it('refuses an approver not on the list and names who can', () => {
    assert.deepEqual(checkApproval(policy, ['migrations/1.sql'], { linearEmail: 'sara@example.com' }), { ok: false, need: ['omar'] });
    assert.deepEqual(checkApproval(policy, ['migrations/1.sql'], { linearEmail: 'omar@example.com' }), { ok: true, who: 'omar' });
  });

  it('lets anyone approve unguarded files, keeping their email when unknown', () => {
    assert.deepEqual(checkApproval(policy, ['README.md'], { email: 'dev@example.com' }), { ok: true, who: 'dev@example.com' });
  });

  it('refuses an anonymous approval', () => {
    assert.equal(checkApproval(policy, ['README.md'], {}).ok, false);
  });
});
