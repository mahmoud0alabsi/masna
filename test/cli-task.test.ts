import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyPipelineFlags, localActor, parseTaskCommand, pipelineDoctor } from '../src/cli-tasks.ts';
import { DEFAULT_LINEAR_STATES, type FactoryConfig } from '../src/config.ts';
import { project } from './helpers.ts';

describe('masna task arguments', () => {
  it('parses each subcommand', () => {
    assert.deepEqual(parseTaskCommand('new', ['web', 'Add', 'CSV', 'export'], 'details'), { kind: 'new', project: 'web', title: 'Add CSV export', body: 'details' });
    assert.deepEqual(parseTaskCommand('list', []), { kind: 'list', project: undefined });
    assert.deepEqual(parseTaskCommand('list', ['web']), { kind: 'list', project: 'web' });
    assert.deepEqual(parseTaskCommand('show', ['7']), { kind: 'show', num: 7 });
    assert.deepEqual(parseTaskCommand('approve', ['7']), { kind: 'approve', num: 7 });
    assert.deepEqual(parseTaskCommand('revise', ['7', 'keep', 'the', 'old', 'API']), { kind: 'revise', num: 7, notes: 'keep the old API' });
    assert.deepEqual(parseTaskCommand('retry', ['7']), { kind: 'retry', num: 7 });
    assert.deepEqual(parseTaskCommand('pause', ['7']), { kind: 'pause', num: 7 });
    assert.deepEqual(parseTaskCommand('resume', ['web#7']), { kind: 'resume', project: 'web', num: 7 });
    assert.deepEqual(parseTaskCommand('note', ['7', 'use', 'tabs']), { kind: 'note', num: 7, notes: 'use tabs' });
    assert.deepEqual(parseTaskCommand('cancel', ['7']), { kind: 'cancel', num: 7 });
    assert.deepEqual(parseTaskCommand('back-to-plan', ['7']), { kind: 'back-to-plan', num: 7 });
  });

  it('takes a task as project#number', () => {
    assert.deepEqual(parseTaskCommand('show', ['web#7']), { kind: 'show', project: 'web', num: 7 });
  });

  it('refuses bad input with the usage line', () => {
    assert.throws(() => parseTaskCommand('new', ['web']), /task new <project> <title>/);
    assert.throws(() => parseTaskCommand('show', ['x']), /task number/);
    assert.throws(() => parseTaskCommand('revise', ['7']), /notes/);
    assert.throws(() => parseTaskCommand('dance', []), /usage: masna task/);
  });
});

describe('masna project set: pipeline flags', () => {
  it('turns the pipeline on with a push token and sets up Linear with default statuses', () => {
    const p = applyPipelineFlags(project('web'), { pipeline: 'on', 'push-token-env': 'WEB_PUSH', 'linear-team': 'ENG', 'linear-key-env': 'LINEAR_API_KEY' });
    assert.equal(p.pipeline, true);
    assert.equal(p.pushTokenEnv, 'WEB_PUSH');
    assert.deepEqual(p.linear, { apiKeyEnv: 'LINEAR_API_KEY', team: 'ENG', label: 'masna', states: DEFAULT_LINEAR_STATES });
  });

  it('maps Masna states to the team\'s Linear statuses, and default puts one back', () => {
    const linear = applyPipelineFlags(project('web'), { 'linear-team': 'ENG', 'linear-key-env': 'LINEAR_API_KEY' });
    const mapped = applyPipelineFlags(linear, { 'linear-state': ['plan_review=Todo', 'approved = In Progress'] });
    assert.equal(mapped.linear?.states.plan_review, 'Todo');
    assert.equal(mapped.linear?.states.approved, 'In Progress');
    assert.equal(mapped.linear?.states.done, 'Done');
    assert.equal(applyPipelineFlags(mapped, { 'linear-state': ['plan_review=default'] }).linear?.states.plan_review, 'Plan review');
    assert.throws(() => applyPipelineFlags(linear, { 'linear-state': ['review=Todo'] }), /plan_review/);
    assert.throws(() => applyPipelineFlags(linear, { 'linear-state': ['done'] }), /STATE=STATUS/);
    assert.throws(() => applyPipelineFlags(project('web'), { 'linear-state': ['done=Shipped'] }), /Linear/);
  });

  it('sets agents and turns the pipeline off', () => {
    const on = applyPipelineFlags(project('web'), { pipeline: 'on', 'push-token-env': 'P', agent: 'codex', 'agent-credential-env': 'OPENAI_API_KEY' });
    assert.deepEqual(on.agent, { runner: 'codex', credentialEnv: 'OPENAI_API_KEY' });
    assert.equal(applyPipelineFlags(on, { pipeline: 'off' }).pipeline, false);
  });

  it('sets a Linear project on an existing Linear setup, and refuses one without Linear', () => {
    const withLinear = applyPipelineFlags(project('web'), { 'linear-team': 'PER', 'linear-key-env': 'LINEAR_API_KEY' });
    const p = applyPipelineFlags(withLinear, { 'linear-project': 'Nest Egg' });
    assert.equal(p.linear?.project, 'Nest Egg');
    assert.equal(p.linear?.team, 'PER');
    assert.throws(() => applyPipelineFlags(project('web'), { 'linear-project': 'Nest Egg' }), /--linear-key-env/);
  });

  it('switches the unprotected-branch allowance on and off', () => {
    const on = applyPipelineFlags(project('web'), { 'allow-unprotected-branch': 'on' });
    assert.equal(on.allowUnprotectedBranch, true);
    const off = applyPipelineFlags(on, { 'allow-unprotected-branch': 'off' });
    assert.equal(off.allowUnprotectedBranch, undefined);
    assert.throws(() => applyPipelineFlags(project('web'), { 'allow-unprotected-branch': 'yes' }), /on or off/);
  });

  it('switches deleting branches after merge on and off', () => {
    const on = applyPipelineFlags(project('web'), { 'delete-branch': 'on' });
    assert.equal(on.deleteBranch, true);
    assert.equal(applyPipelineFlags(on, { 'delete-branch': 'off' }).deleteBranch, undefined);
    assert.throws(() => applyPipelineFlags(project('web'), { 'delete-branch': 'yes' }), /on or off/);
  });

  it('refuses a Linear team without a key env, and odd values', () => {
    assert.throws(() => applyPipelineFlags(project('web'), { 'linear-team': 'ENG' }), /--linear-key-env/);
    assert.throws(() => applyPipelineFlags(project('web'), { pipeline: 'maybe' }), /on or off/);
  });
});

describe('local actor', () => {
  it('prefers MASNA_USER, then git user.email', () => {
    assert.equal(localActor({ MASNA_USER: 'a@x' }, () => 'b@x\n'), 'a@x');
    assert.equal(localActor({}, () => 'b@x\n'), 'b@x');
    assert.equal(localActor({}, () => { throw new Error('no git'); }), undefined);
  });
});

describe('masna doctor', () => {
  const cfg: FactoryConfig = {
    home: '/tmp',
    deployment: 'individual',
    projects: [project('web', { pipeline: true, pushTokenEnv: 'WEB_PUSH', linear: { apiKeyEnv: 'LIN', team: 'ENG', label: 'factory', states: { ...DEFAULT_LINEAR_STATES } } })],
  };
  const probe = (o: { docker?: boolean; image?: boolean; protectedBranch?: boolean; states?: string[]; testCommand?: string | null; installCommand?: string | null; playwright?: string } = {}) => ({
    testCommand: async () => (o.testCommand === undefined ? 'npm test' : o.testCommand),
    installCommand: async () => (o.installCommand === undefined ? 'npm ci' : o.installCommand),
    playwrightVersion: async () => o.playwright ?? null,
    dockerUp: async () => o.docker ?? true,
    imagePresent: async () => o.image ?? true,
    branchProtected: async () => o.protectedBranch ?? true,
    boardColumns: async () => [],
    linearStates: async () => o.states ?? ['Todo', 'Plan review', 'Approved', 'In Progress', 'In Review', 'Done', 'Canceled'],
  });

  it('suggests the matching browser image for a repository that uses Playwright', async () => {
    const env = { WEB_PUSH: 'x', LIN: 'y', CLAUDE_CODE_OAUTH_TOKEN: 'z', MASNA_USER: 'me@x' };
    const hint = (await pipelineDoctor(cfg, env, probe({ playwright: '1.55.0' }))).find((c) => c.id === 'playwright-image')!;
    assert.ok(hint.ok && hint.warn);
    assert.match(hint.line, /--base-image mcr\.microsoft\.com\/playwright:v1\.55\.0-noble/);
    const custom = { ...cfg, projects: [{ ...cfg.projects[0], agent: { baseImage: 'mcr.microsoft.com/playwright:v1.55.0-noble' } }] };
    assert.equal((await pipelineDoctor(custom, env, probe({ playwright: '1.55.0' }))).some((c) => c.id === 'playwright-image'), false);
    assert.equal((await pipelineDoctor(cfg, env, probe())).some((c) => c.id === 'playwright-image'), false);
  });

  it('is clean when everything is in place', async () => {
    const r = await pipelineDoctor(cfg, { WEB_PUSH: 'x', LIN: 'y', CLAUDE_CODE_OAUTH_TOKEN: 'z', MASNA_USER: 'me@x' }, probe());
    assert.deepEqual(r.filter((c) => !c.ok), []);
  });

  it('names every missing piece without printing secret values', async () => {
    const r = await pipelineDoctor(cfg, { WEB_PUSH: 'secret-value' }, probe({ docker: false, protectedBranch: false, states: ['Todo', 'In Progress', 'Done', 'Canceled'] }));
    const bad = r.filter((c) => !c.ok).map((c) => c.line).join('\n');
    assert.match(bad, /Docker/);
    assert.match(bad, /CLAUDE_CODE_OAUTH_TOKEN is not set/);
    // Without its key Linear is only off: advice, with the name of the key to set.
    const linear = r.find((c) => c.id === 'linear-key')!;
    assert.deepEqual([linear.ok, linear.warn, linear.env, linear.fix?.command], [true, true, 'LIN', 'masna env set LIN']);
    assert.equal(linear.line, 'LIN is not set, so tasks are not picked up from Linear for web and its issues are not updated. Tasks you start here still run.');
    assert.match(bad, /MASNA_USER/);
    // An unprotected branch is advice: setup can finish, and it says what will stop without either fix.
    const branch = r.find((c) => c.id === 'branch-protection')!;
    assert.deepEqual([branch.ok, branch.warn], [true, true]);
    assert.match(branch.line, /cannot open its pull request yet.*Protect it.*--allow-unprotected-branch on/);
    assert.match(branch.brief!, /Push to an unprotected branch/);
    assert.ok(!r.map((c) => c.line).join('\n').includes('secret-value'));
  });

  it('an unprotected branch passes while the testing allowance is on, and says so', async () => {
    const allowed: FactoryConfig = { ...cfg, projects: [{ ...cfg.projects[0], allowUnprotectedBranch: true }] };
    const r = await pipelineDoctor(allowed, { WEB_PUSH: 'x', LIN: 'y', CLAUDE_CODE_OAUTH_TOKEN: 'z', MASNA_USER: 'me@x' }, probe({ protectedBranch: false }));
    assert.deepEqual(r.filter((c) => !c.ok), []);
    assert.ok(r.some((c) => /not protected/.test(c.line) && /testing/.test(c.line) && /--allow-unprotected-branch off/.test(c.line)));
  });

  it('flags a repo policy with no pipeline test command, since the factory then runs no tests', async () => {
    const r = await pipelineDoctor(cfg, { WEB_PUSH: 'x', LIN: 'y', CLAUDE_CODE_OAUTH_TOKEN: 'z', MASNA_USER: 'me@x' }, probe({ testCommand: null }));
    const bad = r.filter((c) => !c.ok);
    assert.equal(bad.length, 1);
    assert.match(bad[0].line, /test_command/);
    assert.ok(r.some((c) => c.ok) && !r.some((c) => c.ok && /test_command/.test(c.line)));
    const good = await pipelineDoctor(cfg, { WEB_PUSH: 'x', LIN: 'y', CLAUDE_CODE_OAUTH_TOKEN: 'z', MASNA_USER: 'me@x' }, probe());
    assert.ok(good.some((c) => c.ok && /Tests run with: npm test/.test(c.line)));
  });

  it('warns when tests run without an install step, since each task starts from a fresh checkout', async () => {
    const r = await pipelineDoctor(cfg, { WEB_PUSH: 'x', LIN: 'y', CLAUDE_CODE_OAUTH_TOKEN: 'z', MASNA_USER: 'me@x' }, probe({ installCommand: null }));
    assert.ok(r.some((c) => /WARNING/.test(c.line) && /install_command/.test(c.line)));
    const good = await pipelineDoctor(cfg, { WEB_PUSH: 'x', LIN: 'y', CLAUDE_CODE_OAUTH_TOKEN: 'z', MASNA_USER: 'me@x' }, probe());
    assert.ok(!good.some((c) => /install_command/.test(c.line)));
  });

  it('lists Linear statuses the team is missing', async () => {
    const r = await pipelineDoctor(cfg, { WEB_PUSH: 'x', LIN: 'y', CLAUDE_CODE_OAUTH_TOKEN: 'z', MASNA_USER: 'me@x' }, probe({ states: ['Todo', 'In Progress', 'In Review', 'Done', 'Canceled'] }));
    const bad = r.filter((c) => !c.ok);
    assert.equal(bad.length, 1);
    assert.match(bad[0].line, /Plan review, Approved/);
  });
});
