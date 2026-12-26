import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { OrchestrationView, ProjectSummary, SessionView, Task } from '@api/types.ts';
import { buildCommands } from '../lib/commands.ts';

const all = { killOn: true, killOff: true, tiers: true, approve: true, merge: true, tasks: true, recheck: true, retryJobs: true, config: true };
const session = (can: Partial<SessionView['can']> = {}): SessionView => ({ authed: true, passwordSet: true, deployment: 'team', actor: 'ana', csrf: 'c', can: { ...all, ...can } });
const project = (p: Partial<ProjectSummary> = {}): ProjectSummary =>
  ({ id: 'web', repo: 'o/web', mode: 'enforce', pipeline: true, tiersOn: [], killed: false, ...p }) as ProjectSummary;
const current: OrchestrationView = {
  project: 'web',
  strip: {} as OrchestrationView['strip'],
  items: [
    { id: 'pr:41', kind: 'pr', stage: 'gate', signal: 'needs_person', title: 'Upgrade payment SDK', subtitle: '', pr: 41, updatedAt: '' },
    { id: 'task:3', kind: 'task', stage: 'tasks', signal: 'needs_person', title: 'Dark mode', subtitle: '', task: 3, updatedAt: '' },
  ],
  edges: [],
  agents: [],
  feed: [],
};
const tasks = [{ id: 3, project: 'web', title: 'Dark mode', state: 'plan_review' } as Task, { id: 4, project: 'web', title: 'Flaky test', state: 'stuck' } as Task];
const labels = (cs: { label: string }[]) => cs.map((c) => c.label);

describe('palette commands', () => {
  it('an anonymous team session gets kill on but never kill off, tier on or approve', () => {
    const cs = buildCommands({ projects: [project({ killed: true }), project({ id: 'api' })], session: session({ killOff: false, tiers: false, approve: false }), current, tasks });
    const l = labels(cs);
    assert.ok(!l.some((x) => x.startsWith('Kill switch off')));
    assert.ok(!l.some((x) => x.startsWith('Turn ')));
    assert.ok(!l.some((x) => /approve|review plan/i.test(x)));
    assert.ok(l.includes('Kill switch on: api'));
    assert.ok(l.includes('Kill switch on: all projects'));
  });

  it('offers one check of every project only where there is more than one', () => {
    const many = buildCommands({ projects: [project(), project({ id: 'api' })], session: session(), current, tasks });
    assert.deepEqual(many.find((c) => c.label === 'Check all projects now')?.post, { path: '/api/poll', body: {} });
    assert.ok(!labels(buildCommands({ projects: [project()], session: session(), current, tasks })).includes('Check all projects now'));
  });

  it('kill switch and tier commands carry confirm text', () => {
    const cs = buildCommands({ projects: [project()], session: session(), current, tasks });
    const risky = cs.filter((c) => c.group === 'Act' && (c.label.startsWith('Kill switch on') || c.label.startsWith('Turn ') || c.label.startsWith('Cancel')));
    assert.ok(risky.length >= 4);
    for (const c of risky) assert.ok(c.confirm, c.label);
    assert.ok(labels(cs).includes('Turn low tier on: web'));
  });

  it('jump commands cover every project tab and canvas PR with its number as keyword', () => {
    const cs = buildCommands({ projects: [project()], session: session(), current, tasks });
    const href = (label: string) => cs.find((c) => c.label === label)?.href;
    assert.equal(href('web'), '/p/web/inbox');
    assert.equal(href('Get started'), '/get-started');
    assert.equal(href('web · Inbox'), '/p/web/inbox');
    assert.equal(href('web · Tasks'), '/p/web/tasks');
    assert.equal(href('web · Workflow'), '/p/web/workflow');
    assert.equal(href('web · Insights'), '/p/web/insights');
    assert.equal(href('web · Settings'), '/p/web/settings');
    assert.equal(href('web · Pull requests'), '/p/web/prs');
    assert.equal(href('Inbox, all projects'), '/');
    assert.equal(href('Insights, all projects'), '/insights');
    assert.equal(href('Settings for this computer'), '/settings');
    assert.equal(href('Queue and agents on this computer'), '/settings#queue');
    for (const gone of ['Orchestration', 'Pipeline', 'Spend', 'Ledger', 'Activity']) assert.ok(!labels(cs).includes(`web · ${gone}`), gone);
    assert.ok(!labels(cs).some((l) => /factory/i.test(l)));
    assert.equal(new Set(cs.map((c) => c.id)).size, cs.length); // cmdk keys items by id
    const pr = cs.find((c) => c.label === 'web PR #41 · Upgrade payment SDK');
    assert.equal(pr?.href, '/p/web/prs/41');
    assert.ok(pr?.keywords?.includes('41'));
    const task = cs.find((c) => c.label === 'task 3 · Dark mode');
    assert.equal(task?.href, '/p/web/tasks/3');
    assert.ok(labels(cs).includes('Re-check web #41'));
  });

  it('a pull request a task opened jumps to the task\'s page', () => {
    const items = [...current.items, { id: 'task:9', kind: 'task' as const, stage: 'gate' as const, signal: 'idle' as const, title: 'Dark mode', subtitle: '', task: 9, pr: 41, updatedAt: '' }];
    const cs = buildCommands({ projects: [project()], session: session(), current: { ...current, items }, tasks });
    assert.equal(cs.find((c) => c.label === 'web PR #41 · Upgrade payment SDK')?.href, '/p/web/tasks/9');
  });

  it('a project already killed offers kill off (not on) when allowed', () => {
    const l = labels(buildCommands({ projects: [project({ killed: true })], session: session(), current, tasks }));
    assert.ok(l.includes('Kill switch off: web'));
    assert.ok(!l.includes('Kill switch on: web'));
  });

  it('plan review opens the task page; retry and cancel post', () => {
    const cs = buildCommands({ projects: [project()], session: session(), current, tasks });
    const review = cs.find((c) => c.label === 'Review plan #3');
    assert.equal(review?.href, '/p/web/tasks/3');
    assert.equal(review?.post, undefined);
    assert.deepEqual(cs.find((c) => c.label === 'Retry task #4')?.post, { path: '/api/tasks/4/retry', body: {} });
    assert.ok(cs.find((c) => c.label === 'Cancel task #4')?.confirm);
    assert.ok(labels(cs).includes('Theme: light'));
  });

  it('kill switch off follows where the kill came from, and asks first', () => {
    const off = (killScope: 'project' | 'global' | 'env') =>
      buildCommands({ projects: [project({ killed: true, killScope }), project({ id: 'api', killed: true, killScope })], session: session(), current, tasks }).filter((c) =>
        c.label.startsWith('Kill switch off'),
      );
    const proj = off('project');
    assert.deepEqual(proj.map((c) => c.post?.body), [{ project: 'web', on: false }, { project: 'api', on: false }]);
    for (const c of proj) assert.ok(c.confirm, c.label);
    const all = off('global');
    assert.deepEqual(all.map((c) => [c.label, c.post?.body]), [['Kill switch off: all projects', { project: '*', on: false }]]);
    assert.ok(all[0].confirm);
    assert.deepEqual(off('env'), []);
  });
});
