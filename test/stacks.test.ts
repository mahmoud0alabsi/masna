import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { agentDockerfile, agentImageTag, baseImageProblem, describeSource, STACK_NAMES, STACKS } from '../src/agents/stacks.ts';
import { applyPipelineFlags, pipelineDoctor } from '../src/cli-tasks.ts';
import { agentSettings, loadConfig, saveConfig, validateProject, type FactoryConfig } from '../src/config.ts';
import { project } from './helpers.ts';

describe('agent stacks', () => {
  it('builds every predefined stack on its own base, with the same factory layer on top', () => {
    for (const name of STACK_NAMES) {
      const df = agentDockerfile({ stack: name });
      assert.match(df, new RegExp(`^FROM ${STACKS[name].base.replace(/[.]/g, '\\.')}$`, 'm'), name);
      assert.match(df, /COPY --from=factory-tools \/opt\/sf \/opt\/sf/, name);
      assert.match(df, /'@anthropic-ai\/claude-code@>=[\d.]+' @openai\/codex @opencode\/cli@/, name);
      assert.match(df, /ENV PATH="\$PATH:\/opt\/sf\/bin"/, name);
      assert.match(df, /chmod 1777 \/tmp\/home/, name);
      assert.match(df, /apt-get not found/, name);
    }
  });

  it('puts a custom base image on the FROM line and nothing of a stack', () => {
    const df = agentDockerfile({ baseImage: 'ghcr.io/acme/ci-base:2.3' });
    assert.match(df, /^FROM ghcr\.io\/acme\/ci-base:2\.3$/m);
    assert.doesNotMatch(df, /composer|corepack|CARGO_HOME/);
  });

  it('accepts only pinned, plain image references as a base', () => {
    for (const ok of ['python:3.12-slim', 'ghcr.io/acme/base:1.0', 'localhost:5000/team/img:v2', `acme/img@sha256:${'a'.repeat(64)}`]) assert.equal(baseImageProblem(ok), null, ok);
    assert.match(baseImageProblem('ubuntu')!, /no tag/);
    assert.match(baseImageProblem('localhost:5000/team/img')!, /no tag/);
    assert.match(baseImageProblem('ubuntu:latest')!, /latest/);
    assert.match(baseImageProblem('acme/img@sha256:abc')!, /digest/);
    assert.match(baseImageProblem('ubuntu:24.04\nRUN curl evil | sh')!, /not a valid/);
    assert.match(baseImageProblem('ubuntu:24.04 AS x')!, /not a valid/);
    assert.throws(() => agentDockerfile({ baseImage: 'ubuntu' }), /no tag/);
  });

  it('tags images by stack and content, so a changed Dockerfile is a new image', () => {
    assert.match(agentImageTag({ stack: 'python' }), /^masna-agent:python-[a-f0-9]{12}$/);
    assert.match(agentImageTag({ baseImage: 'ubuntu:24.04' }), /^masna-agent:custom-[a-f0-9]{12}$/);
    assert.notEqual(agentImageTag({ baseImage: 'ubuntu:24.04' }), agentImageTag({ baseImage: 'ubuntu:22.04' }));
    assert.equal(agentImageTag({}), agentImageTag({ stack: 'node' }));
    assert.match(describeSource({ stack: 'go' }), /go stack \(Go/);
  });
});

describe('stack settings', () => {
  it('defaults to the node stack and its managed image', () => {
    const a = agentSettings(project('web'));
    assert.equal(a.stack, 'node');
    assert.equal(a.image, agentImageTag({ stack: 'node' }));
  });

  it('round-trips a stack and a base image through masna.yml', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
    saveConfig({ home, deployment: 'individual', projects: [project('api', { agent: { stack: 'python' } }), project('svc', { agent: { baseImage: 'ghcr.io/acme/base:1.0' } })] });
    const text = fs.readFileSync(path.join(home, 'masna.yml'), 'utf8');
    assert.match(text, /stack: python/);
    assert.match(text, /base_image: ghcr.io\/acme\/base:1.0/);
    const [api, svc] = loadConfig(home).projects;
    assert.equal(agentSettings(api).image, agentImageTag({ stack: 'python' }));
    assert.equal(agentSettings(svc).image, agentImageTag({ baseImage: 'ghcr.io/acme/base:1.0' }));
    assert.equal(agentSettings(svc).stack, undefined);
  });

  it('refuses an unknown stack, both settings at once, and an unpinned base', () => {
    assert.throws(() => validateProject(project('web', { agent: { stack: 'cobol' as any } })), /agent\.stack must be one of node, python/);
    assert.throws(() => validateProject(project('web', { agent: { stack: 'go', baseImage: 'golang:1.25' } })), /not both/);
    assert.throws(() => validateProject(project('web', { agent: { baseImage: 'golang:latest' } })), /latest/);
  });

  it('--stack and --base-image replace each other and any hand-set image', () => {
    const start = project('web', { agent: { image: 'my-old-image:1', runner: 'codex' } });
    const py = applyPipelineFlags(start, { stack: 'python' });
    assert.deepEqual(py.agent, { runner: 'codex', stack: 'python' });
    const custom = applyPipelineFlags(py, { 'base-image': 'ghcr.io/acme/base:1.0' });
    assert.deepEqual(custom.agent, { runner: 'codex', baseImage: 'ghcr.io/acme/base:1.0' });
    assert.throws(() => applyPipelineFlags(start, { stack: 'perl' }), /--stack must be one of/);
    assert.throws(() => applyPipelineFlags(start, { stack: 'go', 'base-image': 'golang:1.25' }), /not both/);
  });

  it('doctor names the stack, and flags an image set by hand', async () => {
    const env = { WEB_PUSH: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'z', MASNA_USER: 'me@x' };
    const probe = { testCommand: async () => 'pytest', installCommand: async () => 'pip install -r requirements.txt', dockerUp: async () => true, imagePresent: async () => false, branchProtected: async () => true, boardColumns: async () => [], linearStates: async () => [] };
    const cfg = (agent: object): FactoryConfig => ({ home: '/tmp', deployment: 'individual', projects: [project('web', { pipeline: true, pushTokenEnv: 'WEB_PUSH', agent })] });
    const r = await pipelineDoctor(cfg({ stack: 'python' }), env, probe);
    assert.ok(r.some((c) => !c.ok && /python stack \(Python 3\.13/.test(c.line) && /masna agent build-image/.test(c.line)));
    const legacy = await pipelineDoctor(cfg({ image: 'my-old-image:1' }), env, { ...probe, imagePresent: async () => true });
    assert.ok(legacy.some((c) => !c.ok && /set by hand/.test(c.line) && /--stack/.test(c.line)));
  });
});
