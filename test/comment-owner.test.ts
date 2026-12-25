import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { applyConfigPatch } from '../src/api/config-edit.ts';
import { buildHistory } from '../src/api/history.ts';
import { loadConfig, saveConfig, yourLogin, type FactoryConfig } from '../src/config.ts';
import { feedbackFromPeople } from '../src/tasks/pr-feedback.ts';
import type { PrComment } from '../src/tasks/types.ts';
import { project } from './helpers.ts';

const comment = (id: string, author: string): PrComment => ({ id, author, body: 'please fix this', at: '2026-12-25T16:00:00Z' });

describe('whose comments', () => {
  it('uses the project\u2019s username over the factory\u2019s', () => {
    const cfg = { githubLogin: 'main-me' } as FactoryConfig;
    assert.equal(yourLogin(cfg), 'main-me');
    assert.equal(yourLogin(cfg, { githubLogin: 'other-me' }), 'other-me');
    assert.equal(yourLogin(cfg, {}), 'main-me');
  });

  it('keeps the username in masna.yml and takes it from the dashboard', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-login-'));
    const done = applyConfigPatch(project('web'), { githubLogin: '@other-me' });
    assert.ok('next' in done, JSON.stringify(done));
    saveConfig({ home, deployment: 'individual', projects: [done.next] });
    assert.equal(loadConfig(home).projects[0].githubLogin, 'other-me');
    const cleared = applyConfigPatch(done.next, { githubLogin: null });
    assert.ok('next' in cleared && cleared.next.githubLogin === undefined);
    assert.ok('error' in applyConfigPatch(project('web'), { githubLogin: 'not a name' }));
  });

  it('acts only on yours and reports the others', async () => {
    let others: PrComment[] = [];
    const mine = await feedbackFromPeople([comment('i1', 'Me'), comment('i2', 'other')], { scope: 'mine', you: 'me', canWrite: async () => true, skipped: (c) => (others = c) });
    assert.deepEqual(mine.map((c) => c.id), ['i1']);
    assert.deepEqual(others.map((c) => c.id), ['i2']);
  });

  it('takes the repository owner\u2019s comments as yours', async () => {
    const mine = await feedbackFromPeople([comment('i1', 'me'), comment('i2', 'Repo-Owner'), comment('i3', 'other')], { scope: 'mine', you: 'me', owner: 'repo-owner', canWrite: async () => true });
    assert.deepEqual(mine.map((c) => c.id), ['i1', 'i2']);
    const unknown = await feedbackFromPeople([comment('i2', 'repo-owner'), comment('i3', 'other')], { scope: 'mine', you: null, owner: 'repo-owner', canWrite: async () => true });
    assert.deepEqual(unknown.map((c) => c.id), ['i2']);
  });

  it('says so in the timeline', () => {
    const task = { id: 1, project: 'web', state: 'pr_open', prNumber: 31, updatedAt: '2026-12-25T16:00:00Z', fixRounds: 0, fixGrant: 0 } as never;
    const event = { seq: 1, ts: '2026-12-25T16:01:00Z', project: 'web', type: 'task.comment_skipped', payload: { task: 1, pr: 31, authors: ['other'], you: 'me' } } as never;
    const step = buildHistory(task, [event], [], null).find((s) => s.text.startsWith('Skipped'))!;
    assert.equal(step.text, 'Skipped a comment from other: not your account');
    assert.match(step.note!, /only on comments from me or the repository/);
  });
});
