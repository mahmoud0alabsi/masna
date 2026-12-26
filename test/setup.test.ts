import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { DEFAULT_LINEAR_STATES, type FactoryConfig } from '../src/config.ts';
import { parsePolicy } from '../src/policy.ts';
import { forgetSetup, setupView } from '../src/api/setup.ts';
import { agentCredentials, challengerCredentials, commentedOut, formatChecks, machineChecks, report, setupChecks, type MachineProbe, type SetupReport } from '../src/setup/checks.ts';
import { quoteValue, setEnvVar, setInText, unsetInText, envNames } from '../src/setup/env-file-edit.ts';
import { guessRepo, suggestPolicy } from '../src/setup/repo-detect.ts';
import { projectId, runWizard, type WizardDeps, type WizardIO } from '../src/setup/wizard.ts';
import { project } from './helpers.ts';

const machine = (o: Partial<MachineProbe> = {}): MachineProbe => ({
  nodeVersion: '24.1.0',
  has: async () => true,
  dockerUp: async () => true,
  configExists: true,
  envFileText: null,
  appConfigured: true,
  actor: 'me@x',
  dashboard: { ok: true, message: 'dashboard built' },
  ...o,
});
const empty: FactoryConfig = { home: '/tmp/masna-home', deployment: 'individual', projects: [] };
const doctorProbe = {
  testCommand: async () => 'npm test',
  installCommand: async () => 'npm ci',
  dockerUp: async () => true,
  imagePresent: async () => true,
  branchProtected: async () => true,
  linearStates: async () => Object.values(DEFAULT_LINEAR_STATES),
  boardColumns: async () => [],
};
const fixes = (checks: { id: string; status: string }[]) => checks.filter((c) => c.status === 'fix').map((c) => c.id);

describe('setup checks from zero', () => {
  it('on a fresh install names everything that is missing, before any project exists', async () => {
    const checks = await machineChecks(empty, {}, machine({ configExists: false, appConfigured: false, dockerUp: async () => false, actor: undefined }));
    assert.deepEqual(fixes(checks), ['docker', 'home', 'agent-credential', 'github-app', 'approver', 'project']);
    const cred = checks.find((c) => c.id === 'agent-credential')!;
    assert.match(cred.line, /CLAUDE_CODE_OAUTH_TOKEN is not set/);
    assert.deepEqual(cred.fix, { who: 'you', command: 'masna agent login' });
    assert.equal(checks.find((c) => c.id === 'home')!.fix!.command, 'masna setup');
  });

  it('says Node is too old, and Docker is not installed rather than not running', async () => {
    const checks = await machineChecks(empty, {}, machine({ nodeVersion: '22.11.0', has: async (c) => c !== 'docker' }));
    assert.match(checks.find((c) => c.id === 'node')!.line, /too old.*Node 24/);
    assert.match(checks.find((c) => c.id === 'docker')!.line, /not installed/);
  });

  it('signs Claude in with masna agent login, which needs no Claude Code on this machine', async () => {
    const checks = await machineChecks(empty, {}, machine({ has: async (c) => c !== 'claude' }));
    const line = checks.find((c) => c.id === 'agent-credential')!.line;
    assert.match(line, /masna agent login/);
    assert.match(line, /claude setup-token yourself/);
  });

  it('in the Docker image, checks that Docker sees the home at the same path', async () => {
    const outside = await machineChecks(empty, {}, machine());
    assert.ok(!outside.some((c) => c.id === 'home-path'));
    const same = await machineChecks(empty, {}, machine({ homeShared: async () => true }));
    assert.equal(same.find((c) => c.id === 'home-path')!.status, 'ok');
    const other = await machineChecks(empty, {}, machine({ homeShared: async () => false }));
    assert.match(other.find((c) => c.id === 'home-path')!.line, /same path on both sides/);
    assert.equal(other.find((c) => c.id === 'home-path')!.status, 'fix');
    const unknown = await machineChecks(empty, {}, machine({ homeShared: async () => null }));
    assert.match(unknown.find((c) => c.id === 'home-path')!.line, /Docker socket/);
  });

  it('in the Docker image, asks for MASNA_USER rather than a git email', async () => {
    const checks = await machineChecks(empty, {}, machine({ actor: undefined, homeShared: async () => true }));
    assert.match(checks.find((c) => c.id === 'approver')!.line, /MASNA_USER/);
    assert.equal(checks.find((c) => c.id === 'approver')!.fix!.command, 'masna env set MASNA_USER');
  });

  it('spots a token line that is commented out in .env', async () => {
    assert.equal(commentedOut('# CLAUDE_CODE_OAUTH_TOKEN=abc\n', 'CLAUDE_CODE_OAUTH_TOKEN'), true);
    assert.equal(commentedOut('#CLAUDE_CODE_OAUTH_TOKEN=abc\nCLAUDE_CODE_OAUTH_TOKEN=x\n', 'CLAUDE_CODE_OAUTH_TOKEN'), false);
    assert.equal(commentedOut(null, 'X'), false);
    const checks = await machineChecks(empty, {}, machine({ envFileText: '# CLAUDE_CODE_OAUTH_TOKEN=sk-secret\n' }));
    const line = checks.find((c) => c.id === 'agent-credential')!.line;
    assert.match(line, /commented out in \.masna\/\.env/);
    assert.doesNotMatch(line, /sk-secret/);
  });

  it('checks every credential the projects sign in with', () => {
    const cfg: FactoryConfig = { ...empty, projects: [project('web', { pipeline: true, agent: { runner: 'codex' } })] };
    assert.deepEqual(agentCredentials(cfg), ['OPENAI_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']);
    assert.deepEqual(agentCredentials(empty), ['CLAUDE_CODE_OAUTH_TOKEN']);
  });

  it('does not ask for the challenger\'s key: a second reviewer session steps in without it', async () => {
    const careful = (challenger?: 'codex'): FactoryConfig => ({ ...empty, projects: [project('web', { pipeline: true, workflow: { preset: 'careful', overrides: challenger ? { challenger } : {} } })] });
    const env = { CLAUDE_CODE_OAUTH_TOKEN: 'z' };
    assert.deepEqual(agentCredentials(careful()), ['CLAUDE_CODE_OAUTH_TOKEN']);
    assert.deepEqual(challengerCredentials(careful()), [{ name: 'OPENAI_API_KEY', chosen: false }]);
    const line = async (cfg: FactoryConfig, e: Record<string, string>) => (await machineChecks(cfg, e, machine())).find((c) => c.line.startsWith('OPENAI_API_KEY'))!;
    const unset = await line(careful(), env);
    assert.equal(unset.status, 'ok');
    assert.match(unset.line, /second session/);
    assert.equal((await line(careful('codex'), env)).status, 'warn');
    assert.match((await line(careful('codex'), { ...env, OPENAI_API_KEY: 'k' })).line, /is set/);
  });

  it('warns, not fails, when projects exist but none has the pipeline on', async () => {
    const checks = await machineChecks({ ...empty, projects: [project('web')] }, { CLAUDE_CODE_OAUTH_TOKEN: 'z' }, machine());
    const p = checks.find((c) => c.id === 'project')!;
    assert.equal(p.status, 'warn');
    assert.equal(p.fix!.command, 'masna project set web --pipeline on --stack node');
    const r = report(checks, { projects: [project('web')] });
    assert.equal(r.ok, true);
    assert.equal(r.ready, false);
  });

  it('joins the project checks with ids, without repeating the factory-wide ones', async () => {
    const cfg: FactoryConfig = { ...empty, projects: [project('web', { pipeline: true })] };
    const env = { CLAUDE_CODE_OAUTH_TOKEN: 'z' };
    const checks = await setupChecks(cfg, env, machine(), { ...doctorProbe, imagePresent: async () => false, testCommand: async () => null, access: () => ({ via: 'app', token: async () => 'tok' }) as never }, 'me@x');
    assert.equal(checks.filter((c) => c.id === 'docker').length, 1);
    assert.equal(checks.filter((c) => c.id === 'agent-credential').length, 1);
    const image = checks.find((c) => c.id === 'agent-image')!;
    assert.deepEqual([image.project, image.status, image.fix], ['web', 'fix', { who: 'cli', command: 'masna agent build-image' }]);
    assert.equal(checks.find((c) => c.id === 'policy-test-command')!.fix!.who, 'repo');
    assert.match(formatChecks(checks), /^web\n(.*\n)*  ✗ Agent image/m);
    assert.doesNotMatch(formatChecks(checks), /\x1b\[/, 'no colour unless asked');
    assert.equal(report(checks, cfg).ready, false);
  });

  it('is ready once nothing needs fixing, the App is there and a project has the pipeline on', async () => {
    const cfg: FactoryConfig = { ...empty, projects: [project('web', { pipeline: true })] };
    const checks = await setupChecks(cfg, { CLAUDE_CODE_OAUTH_TOKEN: 'z' }, machine(), { ...doctorProbe, access: () => ({ via: 'app', token: async () => 'tok' }) as never }, 'me@x');
    assert.deepEqual(fixes(checks), []);
    assert.equal(report(checks, cfg).ready, true);
  });

  it('calls itself Masna in every line, never the factory', async () => {
    const linear = { apiKeyEnv: 'LINEAR_API_KEY', team: 'ENG', label: 'masna', states: { ...DEFAULT_LINEAR_STATES } };
    const cfg: FactoryConfig = { ...empty, projects: [project('web', { pipeline: true, linear, agent: { image: 'mine:1' } } as never)] };
    const probes = [
      { ...doctorProbe, access: () => ({ via: 'app', token: async () => 'tok' }) as never },
      { ...doctorProbe, branchProtected: async () => false, testCommand: async () => null, linearStates: async () => [], access: () => ({ via: 'tokens', token: async () => 'tok' }) as never },
      { ...doctorProbe, access: () => ({ via: 'tokens', token: async () => undefined }) as never },
    ];
    for (const probe of probes) {
      const checks = await setupChecks(cfg, { LINEAR_API_KEY: 'k' }, machine(), probe, 'me@x');
      for (const c of checks) assert.doesNotMatch(`${c.line} ${c.brief ?? ''}`, /factory/i);
    }
    const home = (await machineChecks(empty, {}, machine())).find((c) => c.id === 'home')!;
    assert.equal(home.line, "Masna's folder is /tmp/masna-home (individual).");
  });

  it('asks for a Linear key or a board token only of a project that uses Linear or a board', async () => {
    const access = () => ({ via: 'app', token: async () => 'tok' }) as never;
    const env = { CLAUDE_CODE_OAUTH_TOKEN: 'z' };
    const run = (projects: FactoryConfig['projects'], more: Record<string, string> = {}, probe = {}) => setupChecks({ ...empty, projects }, { ...env, ...more }, machine(), { ...doctorProbe, access, ...probe }, 'me@x');
    const ids = (checks: { id: string }[]) => checks.map((c) => c.id).filter((id) => /^(linear|board)-/.test(id));

    // Neither is set up: no line about them at all, and nothing to fix.
    const plain = await run([project('web', { pipeline: true })]);
    assert.deepEqual(ids(plain), []);
    assert.deepEqual(fixes(plain), []);

    // The project takes its tasks from there: without the key that sync is off, and nothing else.
    // Tasks started on the dashboard still run, so it is an optional step and Masna is ready.
    const linear = { apiKeyEnv: 'LINEAR_API_KEY', team: 'ENG', label: 'masna', states: { ...DEFAULT_LINEAR_STATES } };
    const board = { url: 'https://github.com/users/me/projects/2', tokenEnv: 'MASNA_BOARD_TOKEN', states: {} };
    const projects = [project('web', { pipeline: true, linear }), project('api', { pipeline: true, board } as never)];
    const missing = await run(projects);
    assert.deepEqual(fixes(missing), []);
    const advice = missing.filter((c) => c.status === 'warn' && /^(linear|board)-/.test(c.id));
    // The key's name stays on the check, so the dashboard's key form still takes it.
    assert.deepEqual(advice.map((c) => [c.id, c.project, c.env, c.fix?.command]), [['linear-key', 'web', 'LINEAR_API_KEY', 'masna env set LINEAR_API_KEY'], ['board-token', 'api', 'MASNA_BOARD_TOKEN', 'masna env set MASNA_BOARD_TOKEN']]);
    assert.equal(advice[0].line, 'LINEAR_API_KEY is not set, so tasks are not picked up from Linear for web and its issues are not updated. Tasks you start here still run.');
    assert.match(advice[1].line, /^MASNA_BOARD_TOKEN is not set, so tasks are not picked up from the GitHub board for api and its cards are not moved\. Tasks you start here still run\./);
    const rep = report([...missing.filter((c) => c.id !== 'github-app'), { id: 'github-app', project: '-', status: 'ok', line: '' }], { projects });
    assert.deepEqual([rep.ok, rep.ready], [true, true]);
    assert.match(formatChecks(advice), /! LINEAR_API_KEY is not set[^\n]*\n\s+→ masna env set LINEAR_API_KEY/);

    // A key that is set but refused is still something to fix.
    const wrong = await run(projects, { LINEAR_API_KEY: 'bad', MASNA_BOARD_TOKEN: 't' }, { linearStates: async () => Promise.reject(new Error('401 Unauthorized')) });
    assert.deepEqual(fixes(wrong), ['linear-states']);
    const set = await run(projects, { LINEAR_API_KEY: 'k', MASNA_BOARD_TOKEN: 't' });
    assert.deepEqual(fixes(set), []);
  });
});

describe('masna env set', () => {
  it('replaces the line, or the commented-out one, and never leaves two', () => {
    assert.equal(setInText('', 'A', 'x'), 'A=x\n');
    assert.equal(setInText('A=old\nB=2\nA=again\n', 'A', 'new'), 'A=new\nB=2\n');
    assert.equal(setInText('# A=old\nB=2\n', 'A', 'new'), '# A=old\nA=new\nB=2\n');
    assert.equal(unsetInText('A=1\nB=2\n', 'A'), 'B=2\n');
    assert.equal(unsetInText('A=1\n', 'A'), '');
  });

  it('quotes values that need it and refuses ones that cannot be one line', () => {
    assert.equal(quoteValue('sk-ant-oat01-abc_DEF'), 'sk-ant-oat01-abc_DEF');
    assert.equal(quoteValue('a b#c'), "'a b#c'");
    assert.equal(setInText('', 'A', 'it\'s "x"'.replace('"x"', 'x')), 'A="it\'s x"\n');
    assert.throws(() => quoteValue('a\nb'), /line break/);
    assert.throws(() => setInText('', '1BAD', 'x'), /not a valid variable name/);
  });

  it('writes .env only you can read', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'masna-env-'));
    setEnvVar(home, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok1');
    setEnvVar(home, 'CLAUDE_CODE_OAUTH_TOKEN', 'tok2');
    assert.equal(fs.readFileSync(path.join(home, '.env'), 'utf8'), 'CLAUDE_CODE_OAUTH_TOKEN=tok2\n');
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(home, '.env')).mode & 0o777, 0o600); // Windows has no such bits
    assert.deepEqual(envNames(home), ['CLAUDE_CODE_OAUTH_TOKEN']);
    assert.throws(() => setEnvVar(home, 'X', ''), /empty/);
  });
});

describe('guessing a repo', () => {
  const repo = (files: Record<string, string>) => async (f: string) => files[f] ?? null;

  it('reads the stack and commands from the root files', async () => {
    assert.deepEqual(await guessRepo(repo({ 'package.json': '{"scripts":{"test":"vitest"}}', 'pnpm-lock.yaml': '' })), { stack: 'node', install: 'pnpm install --frozen-lockfile', test: 'pnpm test', evidence: ['package.json', 'pnpm-lock.yaml'] });
    assert.equal((await guessRepo(repo({ 'package.json': '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}', 'package-lock.json': '' })))!.test, null);
    assert.deepEqual(await guessRepo(repo({ 'pyproject.toml': '', 'uv.lock': '', 'package.json': '{}' })), { stack: 'python', install: 'uv sync', test: 'uv run pytest', evidence: ['pyproject.toml', 'uv.lock'] });
    assert.equal((await guessRepo(repo({ 'go.mod': '' })))!.test, 'go test ./...');
    assert.equal((await guessRepo(repo({ 'build.gradle.kts': '' })))!.stack, 'java');
    assert.equal(await guessRepo(repo({ 'README.md': '' })), null);
  });

  it('suggests a policy the gate accepts, with the guessed pipeline', async () => {
    const text = suggestPolicy(await guessRepo(repo({ 'package.json': '{"scripts":{"test":"jest"}}', 'package-lock.json': '' })));
    const pol = parsePolicy(text);
    assert.equal(pol.pipeline.installCommand, 'npm ci');
    assert.equal(pol.pipeline.testCommand, 'npm test');
    assert.match(text, /check these before you commit/);
    assert.equal(parsePolicy(suggestPolicy(null)).pipeline.testCommand, undefined);
  });
});

describe('masna setup', () => {
  const r = (fixIds: string[]): SetupReport => ({ ok: !fixIds.length, ready: false, checks: fixIds.map((id) => ({ id, project: id === 'agent-image' ? 'web' : '-', status: 'fix', line: id === 'agent-credential' ? 'CLAUDE_CODE_OAUTH_TOKEN is not set' : `${id} missing`, fix: { who: id === 'agent-image' ? 'cli' : 'you' } })) });

  function harness(o: { interactive: boolean; answers?: string[]; secret?: string; reports: SetupReport[]; projects?: FactoryConfig['projects'] }) {
    const said: string[] = [];
    const ran: string[][] = [];
    const secrets: [string, string][] = [];
    let inited = false;
    const answers = [...(o.answers ?? [])];
    const reports = [...o.reports];
    const cfg: FactoryConfig = { ...empty, projects: o.projects ?? [] };
    const io: WizardIO = {
      interactive: o.interactive,
      say: (t) => said.push(t),
      ask: async (_q, fallback) => (o.interactive ? answers.shift() || fallback : fallback),
      confirm: async (_q, fallback) => (o.interactive ? (answers.shift() ?? 'y') === 'y' : fallback),
      secret: async () => o.secret ?? '',
      run: async (args) => {
        ran.push(args);
        if (args[0] === 'project' && args[1] === 'add') cfg.projects.push(project(args[2], { repo: args[4] }));
        return 0;
      },
    };
    const deps: WizardDeps = {
      config: () => cfg,
      initHome: () => (inited = true),
      checks: async () => reports.length > 1 ? reports.shift()! : reports[0],
      setSecret: (n, v) => secrets.push([n, v]),
      guess: async () => ({ stack: 'python', install: 'uv sync', test: 'uv run pytest', evidence: ['pyproject.toml'] }),
    };
    return { io, deps, said, ran, secrets, inited: () => inited };
  }

  it('without a terminal asks nothing, does what it can and lists the rest', async () => {
    const h = harness({ interactive: false, reports: [r(['home', 'agent-credential', 'github-app', 'project']), r(['agent-credential', 'github-app', 'project']), r(['agent-image']), r([])] });
    await runWizard(h.io, h.deps, { repo: 'acme/My_App' });
    assert.equal(h.inited(), true);
    assert.deepEqual(h.secrets, []);
    assert.deepEqual(h.ran, [['project', 'add', 'my-app', '--repo', 'acme/My_App'], ['project', 'set', 'my-app', '--pipeline', 'on', '--stack', 'python'], ['agent', 'build-image']]);
    assert.ok(h.said.some((s) => /To do: CLAUDE_CODE_OAUTH_TOKEN/.test(s)));
    assert.ok(h.said.some((s) => /masna github-app create/.test(s)));
  });

  it('in a terminal takes the token hidden and creates the App when you say yes', async () => {
    const h = harness({ interactive: true, secret: 'tok', answers: ['y', 'acme/web', '', 'n', 'y'], reports: [r(['agent-credential', 'github-app']), r(['github-app']), r([])] });
    await runWizard(h.io, h.deps);
    assert.deepEqual(h.secrets, [['CLAUDE_CODE_OAUTH_TOKEN', 'tok']]);
    assert.deepEqual(h.ran[0], ['github-app', 'create']);
    assert.deepEqual(h.ran[2], ['project', 'set', 'web', '--pipeline', 'on', '--stack', 'python']);
    assert.ok(!h.said.join('\n').includes('tok\n'));
  });

  it('asks once whether to delete branches after merge, and sets it on the new project', async () => {
    const h = harness({ interactive: true, secret: 'tok', answers: ['y', 'acme/web', '', 'y', 'y'], reports: [r(['agent-credential', 'github-app']), r(['github-app']), r([])] });
    await runWizard(h.io, h.deps);
    assert.deepEqual(h.ran[2], ['project', 'set', 'web', '--pipeline', 'on', '--stack', 'python', '--delete-branch', 'on']);
  });

  it('on a guided terminal picks the stack from a list and opens and closes the session', async () => {
    const h = harness({ interactive: true, secret: 'tok', answers: ['n', 'acme/web', 'n'], reports: [r(['agent-credential', 'github-app']), r(['github-app']), r([])] });
    const marks: string[] = [];
    let offered: string[] = [];
    const io: WizardIO = {
      ...h.io,
      intro: (t) => marks.push(`intro:${t}`),
      outro: (t) => marks.push(`outro:${t.trim().split(' ').slice(0, 3).join(' ')}`),
      choose: async (_q, options, fallback) => {
        offered = options.map((o) => o.value);
        assert.equal(fallback, 'python', 'the guess is the default');
        return 'go';
      },
    };
    await runWizard(io, h.deps);
    assert.ok(offered.includes('node') && offered.includes('rust'));
    assert.deepEqual(h.ran.at(-1), ['project', 'set', 'web', '--pipeline', 'on', '--stack', 'go']);
    assert.deepEqual(marks, ['intro:Masna setup', 'outro:Start Masna with']);
  });

  it('stops early when Node is too old', async () => {
    const h = harness({ interactive: false, reports: [{ ok: false, ready: false, checks: [{ id: 'node', project: '-', status: 'fix', line: 'Node 22 is too old' }] }] });
    await runWizard(h.io, h.deps);
    assert.deepEqual(h.ran, []);
    assert.equal(h.inited(), false);
  });

  it('turns repo names into project ids', () => {
    assert.equal(projectId('acme/My_App.js', []), 'my-app-js');
    assert.equal(projectId('acme/web', ['web']), 'web-2');
  });
});

describe('GET /api/setup', () => {
  it('keeps the answer for a minute, unless refreshed or masna.yml changed', async () => {
    forgetSetup();
    let runs = 0;
    const run = async (): Promise<SetupReport> => ({ ok: true, ready: true, checks: [{ id: 'n', project: '-', status: 'ok', line: String(++runs) }] });
    const cfg: FactoryConfig = { ...empty };
    await setupView(cfg, { run, now: 0 });
    await setupView(cfg, { run, now: 30_000 });
    assert.equal(runs, 1);
    await setupView(cfg, { run, now: 30_000, refresh: true });
    assert.equal(runs, 2);
    await setupView({ ...cfg, projects: [project('web')] }, { run, now: 31_000 });
    assert.equal(runs, 3);
    await setupView({ ...cfg, projects: [project('web')] }, { run, now: 200_000 });
    assert.equal(runs, 4);
    forgetSetup();
  });
});

describe('the setup skill', () => {
  const dir = path.join(import.meta.dirname, '..', 'plugins', 'masna', 'skills', 'masna-setup');
  const skill = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');

  it('has the frontmatter agents need and links only to files that exist', () => {
    assert.match(skill, /^---\nname: masna-setup\ndescription: .{40,}\n---\n/);
    for (const [, link] of skill.matchAll(/\]\((references\/[^)]+)\)/g)) assert.ok(fs.existsSync(path.join(dir, link)), link);
  });

  it('explains every doctor check id', async () => {
    const doc = fs.readFileSync(path.join(dir, 'references', 'troubleshooting.md'), 'utf8');
    const ids = new Set((await machineChecks(empty, {}, machine({ serving: false }))).map((c) => c.id));
    for (const src of ['src/cli-tasks.ts', 'src/setup/probe.ts']) {
      for (const [, id] of fs.readFileSync(path.join(import.meta.dirname, '..', src), 'utf8').matchAll(/(?:, |id: )'([a-z]+(?:-[a-z]+)*)'(?:, (?:you|\{)|\);|,\n)/g)) if (id !== 'unused') ids.add(id); // new Sandbox(exec, 'unused') looks like an id
    }
    for (const id of ['agent-image', 'github-access', 'branch-protection', 'policy-test-command', 'linear-states', 'local-ci']) assert.ok(ids.has(id), `${id} not found in the sources`);
    for (const id of ids) assert.match(doc, new RegExp(`\`${id}\``), `${id} is not in troubleshooting.md`);
  });

  it('keeps the plugin manifests pointing at the skill', () => {
    const market = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '.claude-plugin', 'marketplace.json'), 'utf8'));
    assert.equal(market.plugins[0].source, './plugins/masna');
    assert.ok(fs.existsSync(path.join(import.meta.dirname, '..', 'plugins', 'masna', '.claude-plugin', 'plugin.json')));
  });
});
