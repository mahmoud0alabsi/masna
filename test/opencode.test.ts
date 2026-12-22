import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { OpenCodeRunner, Sandbox, type Exec, type ExecOpts, type RunOptions } from '../src/agents/runner.ts';
import { agentDockerfile } from '../src/agents/stacks.ts';
import { applyConfigPatch } from '../src/api/config-edit.ts';
import { agentFor, agentSettings, modelMismatches, validateProject, type FactoryConfig } from '../src/config.ts';
import { BUILTIN_TRIPWIRES } from '../src/policy.ts';
import { credentialRows } from '../src/api/factory-settings.ts';
import { agentCredentials, machineChecks, type MachineProbe } from '../src/setup/checks.ts';
import { AGENT_CONFIG_PATHS, modelAgent, modelFor, parseWorkflow } from '../src/workflow/workflow.ts';
import { project } from './helpers.ts';

type Call = { args: string[]; opts: ExecOpts };

function sandbox(calls: Call[], reply: { code?: number; stdout?: string; stderr?: string } = {}): Sandbox {
  const exec: Exec = async (_cmd, args, opts = {}) => {
    calls.push({ args, opts });
    return { code: reply.code ?? 0, stdout: reply.stdout ?? '', stderr: reply.stderr ?? '', timedOut: false };
  };
  return new Sandbox(exec, 'img:1');
}

const lines = (...events: object[]) => events.map((e) => JSON.stringify(e)).join('\n');
const text = (t: string) => ({ type: 'text', part: { type: 'text', text: t } });
const finish = (cost: number, input: number, output: number, extra: { reasoning?: number; read?: number; write?: number } = {}) => ({
  type: 'step_finish',
  part: { type: 'step-finish', cost, tokens: { input, output, reasoning: extra.reasoning ?? 0, cache: { read: extra.read ?? 0, write: extra.write ?? 0 } } },
});
const DONE = lines({ type: 'step_start' }, text('done'), finish(0.5, 10, 20));

async function run(o: Partial<RunOptions>, reply: { code?: number; stdout?: string; stderr?: string } = { stdout: DONE }) {
  const calls: Call[] = [];
  const r = await new OpenCodeRunner(sandbox(calls, reply), 'OPENCODE_API_KEY', { OPENCODE_API_KEY: 'sk-oc' }).run({
    role: 'build', prompt: 'do it', workdir: '/w/repo', timeoutMs: 1000, readOnly: false, model: 'opencode-go/kimi-k3', ...o,
  });
  return { r, calls };
}

describe('OpenCode runner', () => {
  it('runs headless in the container with the model, the prompt on stdin and the key by name only', async () => {
    const { calls } = await run({});
    const { args, opts } = calls[0];
    assert.deepEqual(args.slice(args.indexOf('img:1') + 1), ['opencode', 'run', '--standalone', '--format', 'json', '--model', 'opencode-go/kimi-k3', '--auto']);
    assert.equal(opts.input, 'do it');
    assert.equal(opts.env?.OPENCODE_API_KEY, 'sk-oc');
    assert.ok(!args.join(' ').includes('sk-oc'));
    assert.equal(opts.env?.OPENCODE_DISABLE_AUTOUPDATE, '1');
    assert.ok(args.includes('/w/repo:/work'), 'a build can write');
    assert.equal(opts.env?.OPENCODE_CONFIG_CONTENT, undefined);
  });

  it('cannot write when read-only: everything denied but reading, and the code mounted read-only', async () => {
    const { calls } = await run({ role: 'review', readOnly: true });
    const { args, opts } = calls[0];
    assert.ok(!args.includes('--auto'));
    assert.ok(args.includes('/w/repo:/work:ro'));
    assert.ok(args.includes('OPENCODE_CONFIG_CONTENT'));
    assert.deepEqual(JSON.parse(opts.env!.OPENCODE_CONFIG_CONTENT), { permission: { '*': 'deny', read: 'allow', grep: 'allow', glob: 'allow' } });
  });

  it('lets a read-only run open the screenshots folder, and attaches each picture', async () => {
    const { calls } = await run({ role: 'review', readOnly: true, images: { dir: '/h/screens', files: ['a.png', 'b.png'] } });
    const { args, opts } = calls[0];
    assert.ok(args.includes('--file=/masna/screens/a.png') && args.includes('--file=/masna/screens/b.png'));
    assert.ok(args.includes('/h/screens:/masna/screens:ro'));
    assert.deepEqual(JSON.parse(opts.env!.OPENCODE_CONFIG_CONTENT).permission.external_directory, { '/masna/screens/*': 'allow' });
  });

  it('takes the answer from the last step and adds up tokens and cost over all steps', async () => {
    const stdout = lines(
      { type: 'step_start' }, text('Let me look.'), finish(0.25, 100, 5, { read: 40, write: 10 }),
      { type: 'step_start' }, text('The plan:'), text('1. Do it.'), finish(0.5, 200, 30, { reasoning: 7 }),
    );
    const { r } = await run({}, { stdout });
    assert.equal(r.ok, true);
    assert.equal(r.output, 'The plan:\n1. Do it.');
    assert.deepEqual(r.usage, { costUsd: 0.75, inputTokens: 350, outputTokens: 42, model: 'opencode-go/kimi-k3' });
  });

  it('leaves the price unknown when OpenCode reports no cost for a paid model, and says $0 for a free one', async () => {
    const stdout = lines({ type: 'step_start' }, text('ok'), finish(0, 10, 2));
    assert.equal((await run({}, { stdout })).r.usage?.costUsd, undefined);
    assert.equal((await run({ model: 'opencode/deepseek-v4.1-flash-free' }, { stdout })).r.usage?.costUsd, 0);
    assert.equal((await run({ model: 'opencode/big-pickle' }, { stdout })).r.usage?.costUsd, 0);
  });

  it('fails with OpenCode\'s own message on an error event', async () => {
    for (const error of [{ type: 'provider.no-route', message: 'Model unavailable: opencode/nope' }, { name: 'UnknownError', data: { message: 'Model unavailable: opencode/nope' } }]) {
      const { r } = await run({}, { code: 1, stdout: lines({ type: 'error', error }) });
      assert.equal(r.ok, false);
      assert.equal(r.output, 'Model unavailable: opencode/nope');
    }
  });

  it('fails when a run ends with no answer', async () => {
    const { r } = await run({}, { stdout: '', stderr: 'boom' });
    assert.deepEqual([r.ok, r.output], [false, 'boom']);
  });

  it('never runs without a chosen model: OpenCode\'s own default may be a model that trains on the code', async () => {
    const { r, calls } = await run({ model: null });
    assert.equal(calls.length, 0);
    assert.equal(r.ok, false);
    assert.match(r.output, /choose a model/i);
  });
});

describe('OpenCode in the settings', () => {
  const oc = (agent: object, workflow?: object) => project('web', { pipeline: true, agent: agent as any, ...(workflow ? { workflow: workflow as any } : {}) });
  const models = (m: Record<string, string>) => ({ preset: 'standard', overrides: { models: m } });

  it('is a builder and reviewer that signs in with OPENCODE_API_KEY', () => {
    const p = oc({ runner: 'opencode', reviewer: 'opencode' });
    validateProject(p);
    assert.equal(agentSettings(p).credentialEnv, 'OPENCODE_API_KEY');
    assert.equal(agentSettings(p).reviewerCredentialEnv, 'OPENCODE_API_KEY');
    assert.equal(agentSettings(oc({ reviewer: 'opencode' })).reviewerCredentialEnv, 'OPENCODE_API_KEY');
    assert.deepEqual(agentFor(oc({ reviewer: 'opencode' }), 'challenge'), { kind: 'claude-code', credentialEnv: 'CLAUDE_CODE_OAUTH_TOKEN' });
    assert.deepEqual(agentFor({}, 'challenge', 'opencode'), { kind: 'opencode', credentialEnv: 'OPENCODE_API_KEY' });
    assert.equal(parseWorkflow({ challenger: 'opencode' })?.overrides.challenger, 'opencode');
  });

  it('owns every model name with a slash', () => {
    for (const m of ['opencode/claude-sonnet-5-5', 'opencode-go/kimi-k3', 'openrouter/qwen/qwen3']) assert.equal(modelAgent(m), 'opencode', m);
    assert.equal(modelFor({ default: 'claude-sonnet-5-5', build: 'opencode-go/kimi-k3' }, 'build', 'opencode'), 'opencode-go/kimi-k3');
    assert.equal(modelFor({ default: 'opencode-go/kimi-k3' }, 'plan', 'claude-code'), null);
    assert.deepEqual(modelMismatches(oc({ runner: 'opencode' }, models({ build: 'gpt-5-codex' }))), ['workflow models.build is gpt-5-codex, which OpenCode (the agent on that step) cannot run']);
  });

  it('is chosen from the dashboard', () => {
    const r = applyConfigPatch(project('web'), { agent: { runner: 'opencode', reviewer: 'opencode' } });
    assert.ok(!('error' in r));
    assert.deepEqual(r.next.agent, { runner: 'opencode', reviewer: 'opencode' });
  });

  it('is kept from the change under review, and its config files are flagged by the gate', () => {
    for (const f of ['.opencode', 'opencode.json', 'opencode.jsonc']) assert.ok(AGENT_CONFIG_PATHS.includes(f), f);
    const paths = BUILTIN_TRIPWIRES.find((t) => t.name === 'agent-instructions')!.paths;
    for (const f of ['.opencode/**', '**/opencode.json', '**/opencode.jsonc']) assert.ok(paths.includes(f), f);
  });

  it('is in the agent image at a pinned version, with one copy of the program', () => {
    const df = agentDockerfile({ stack: 'node' });
    assert.match(df, /@opencode\/cli@2\.\d+\.\d+/);
    assert.match(df, /rm -rf [^\n]*@opencode\/cli-\*/);
  });
});

describe('OpenCode setup checks', () => {
  const probe: MachineProbe = { nodeVersion: 'v24.1.0', has: async () => true, dockerUp: async () => true, configExists: true, appConfigured: true, actor: 'me@x.dev', dashboard: { ok: true } as MachineProbe['dashboard'], envFileText: null };
  const cfg = (workflow?: object): FactoryConfig => ({
    home: '/h', deployment: 'individual',
    projects: [project('web', { pipeline: true, agent: { runner: 'opencode', reviewer: 'opencode' }, ...(workflow ? { workflow: workflow as any } : {}) })],
  }) as FactoryConfig;

  it('asks for the OpenCode key', async () => {
    assert.deepEqual(agentCredentials(cfg()), ['OPENCODE_API_KEY']);
  });

  it('says which steps still need a model', async () => {
    const find = async (c: FactoryConfig) => (await machineChecks(c, { OPENCODE_API_KEY: 'k' }, probe)).find((x) => x.id === 'agent-model');
    const missing = (await find(cfg()))!;
    assert.equal(missing.status, 'fix');
    assert.match(missing.line, /web.*Plan, Build, Review/);
    assert.equal(await find(cfg({ preset: 'standard', overrides: { models: { default: 'opencode-go/kimi-k3' } } })), undefined);
  });

  const withModels = (m: Record<string, string>) => cfg({ preset: 'standard', overrides: { models: m } });
  const key = async (c: FactoryConfig) => (await machineChecks(c, {}, probe)).find((x) => x.id === 'agent-credential')!;

  it('needs no key when every step OpenCode runs has a free model', async () => {
    for (const m of ['opencode/big-pickle', 'opencode/deepseek-v4.1-flash-free']) {
      const c = withModels({ default: m });
      assert.equal((await key(c)).status, 'ok', m);
      assert.match((await key(c)).line, /free models/);
      assert.equal(credentialRows(c.projects, true, {}).find((r) => r.name === 'OPENCODE_API_KEY')!.needed, false);
    }
  });

  it('still needs the key when any step has a paid model, or none yet', async () => {
    for (const c of [withModels({ default: 'opencode/big-pickle', review: 'opencode-go/kimi-k3' }), withModels({ default: 'opencode-go/glm-5.3-free' }), cfg()]) {
      assert.equal((await key(c)).status, 'fix');
      assert.equal(credentialRows(c.projects, true, {}).find((r) => r.name === 'OPENCODE_API_KEY')!.needed, true);
    }
  });
});
