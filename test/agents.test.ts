import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RunEventBody } from '../src/api/types.ts';
import { baseEnv, ClaudeCodeRunner, CodexRunner, OpenCodeRunner, realExec, Sandbox, type AgentInput, type AgentRunner, type Exec, type ExecOpts, type RunOptions } from '../src/agents/runner.ts';
import { gitUrl, Workspace } from '../src/git/workspace.ts';

type Call = { cmd: string; args: string[]; opts: ExecOpts };

function fakeExec(calls: Call[], reply: (c: Call) => { code?: number; stdout?: string; stderr?: string; timedOut?: boolean } = () => ({})): Exec {
  return async (cmd, args, opts = {}) => {
    const c = { cmd, args, opts };
    calls.push(c);
    const r = reply(c);
    return { code: r.code ?? 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '', timedOut: r.timedOut ?? false };
  };
}

describe('realExec', () => {
  it('a process that exits without reading its input returns, it does not throw EPIPE', async () => {
    const r = await realExec(process.execPath, ['-e', 'process.exit(3)'], { input: 'x'.repeat(4 * 1024 * 1024) });
    assert.equal(r.code, 3);
  });
});

describe('what a process gets from Masna', () => {
  const env = { PATH: '/bin', HOME: '/h', DOCKER_HOST: 'tcp://x', GH_TOKEN: 'secret', USERPROFILE: 'C:\\Users\\me', SystemRoot: 'C:\\Windows', APPDATA: 'C:\\a' };
  it('is enough to find Docker, and no secret', () => {
    assert.deepEqual(baseEnv(env, 'linux'), { PATH: '/bin', HOME: '/h', DOCKER_HOST: 'tcp://x' });
  });
  it('has what Windows programs need too, and the home Windows calls something else', () => {
    assert.deepEqual(baseEnv({ ...env, HOME: undefined }, 'win32'), { PATH: '/bin', HOME: 'C:\\Users\\me', DOCKER_HOST: 'tcp://x', USERPROFILE: 'C:\\Users\\me', SystemRoot: 'C:\\Windows', APPDATA: 'C:\\a' });
  });
});

describe('sandbox', () => {
  it('needs Docker to run Linux containers', async () => {
    const says = (code: number, stdout: string) => new Sandbox(fakeExec([], () => ({ code, stdout })), 'img:1').available();
    assert.equal(await says(0, '29.7.2 linux\n'), true);
    assert.equal(await says(0, '29.7.2 windows\r\n'), false);
    assert.equal(await says(1, ''), false);
  });
  it('passes credentials by name only and can cut the network', async () => {
    const calls: Call[] = [];
    const sb = new Sandbox(fakeExec(calls), 'img:1');
    await sb.run({ workdir: '/w/repo', command: ['sh', '-c', 'npm test'], env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-secret' }, timeoutMs: 1000, network: false });
    const { cmd, args, opts } = calls[0];
    assert.equal(cmd, 'docker');
    assert.ok(!args.join(' ').includes('sk-secret'), 'token value must not be on the command line');
    assert.ok(args.includes('CLAUDE_CODE_OAUTH_TOKEN'));
    assert.equal(opts.env?.CLAUDE_CODE_OAUTH_TOKEN, 'sk-secret');
    assert.deepEqual(args.slice(args.indexOf('--network'), args.indexOf('--network') + 2), ['--network', 'none']);
    assert.ok(args.includes('/w/repo:/work'));
    assert.deepEqual(args.slice(-3), ['sh', '-c', 'npm test']);
  });

  it('can use another image and mount extra folders', async () => {
    const calls: Call[] = [];
    const sb = new Sandbox(fakeExec(calls), 'img:1');
    await sb.run({ workdir: '/w', command: ['true'], env: {}, timeoutMs: 1000, network: true, image: 'shots:2', mounts: [{ host: '/h', container: '/c', readOnly: true }, { host: '/o', container: '/out', readOnly: false }] });
    const args = calls[0].args;
    assert.ok(args.includes('shots:2') && !args.includes('img:1'));
    assert.ok(args.includes('/h:/c:ro') && args.includes('/o:/out'));
  });

  it('reports Docker as unavailable when docker info fails', async () => {
    const sb = new Sandbox(fakeExec([], () => ({ code: 1, stderr: 'Cannot connect to the Docker daemon' })), 'img:1');
    assert.equal(await sb.available(), false);
  });

  it('kills the container on timeout', async () => {
    const calls: Call[] = [];
    const sb = new Sandbox(fakeExec(calls, (c) => (c.args[0] === 'run' ? { code: 137, timedOut: true } : {})), 'img:1');
    const r = await sb.run({ workdir: '/w', command: ['true'], env: {}, timeoutMs: 5, network: true });
    assert.equal(r.timedOut, true);
    assert.ok(calls.some((c) => c.args[0] === 'kill'));
  });
});

describe('agent runners', () => {
  it('runs Claude Code read-only for plans and reads cost from its JSON', async () => {
    const calls: Call[] = [];
    const sb = new Sandbox(
      fakeExec(calls, () => ({ stdout: JSON.stringify({ result: 'the plan', is_error: false, total_cost_usd: 0.42, usage: { input_tokens: 10, output_tokens: 20 } }) })),
      'img:1',
    );
    const r = await new ClaudeCodeRunner(sb, 'CLAUDE_CODE_OAUTH_TOKEN', { CLAUDE_CODE_OAUTH_TOKEN: 't' }).run({
      role: 'plan', prompt: 'Write a plan', workdir: '/w', timeoutMs: 1000, readOnly: true,
    });
    const args = calls[0].args;
    assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');
    assert.equal(calls[0].opts.input, 'Write a plan');
    assert.deepEqual([r.ok, r.output, r.usage], [true, 'the plan', { costUsd: 0.42, inputTokens: 10, outputTokens: 20 }]);
  });

  it('lets Claude Code edit and run commands when building', async () => {
    const calls: Call[] = [];
    const sb = new Sandbox(fakeExec(calls, () => ({ stdout: '{"result":"done","is_error":false}' })), 'img:1');
    await new ClaudeCodeRunner(sb, 'K', { K: 'v' }).run({ role: 'build', prompt: 'p', workdir: '/w', timeoutMs: 1000, readOnly: false });
    const args = calls[0].args;
    assert.equal(args[args.indexOf('--permission-mode') + 1], 'bypassPermissions');
    assert.ok(!args.includes('--allowedTools'));
  });

  it('passes the step\'s model to Claude Code and reports the model that did the work', async () => {
    const calls: Call[] = [];
    const out = { result: 'ok', is_error: false, total_cost_usd: 0.5, modelUsage: { 'claude-haiku-5-5': { costUSD: 0.01, inputTokens: 900 }, 'claude-opus-5-5': { costUSD: 0.49, inputTokens: 100 } } };
    const sb = new Sandbox(fakeExec(calls, () => ({ stdout: JSON.stringify(out) })), 'img:1');
    const r = await new ClaudeCodeRunner(sb, 'K', { K: 'v' }).run({ role: 'plan', prompt: 'p', workdir: '/w', timeoutMs: 1000, readOnly: true, model: 'claude-opus-5-5' });
    const args = calls[0].args;
    assert.equal(args[args.indexOf('--model') + 1], 'claude-opus-5-5');
    assert.equal(r.usage?.model, 'claude-opus-5-5');
    const none: Call[] = [];
    await new ClaudeCodeRunner(new Sandbox(fakeExec(none, () => ({ stdout: '{"result":"ok","is_error":false}' })), 'img:1'), 'K', { K: 'v' }).run({ role: 'plan', prompt: 'p', workdir: '/w', timeoutMs: 1, readOnly: true });
    assert.ok(!none[0].args.includes('--model'), 'no model: the agent keeps its own default');
  });

  it('passes the step\'s model to Codex and records it with the tokens', async () => {
    const lines = [
      { type: 'item.completed', item: { type: 'agent_message', text: 'done' } },
      { type: 'turn.completed', usage: { input_tokens: 5, output_tokens: 7 } },
    ].map((l) => JSON.stringify(l)).join('\n');
    const calls: Call[] = [];
    const sb = new Sandbox(fakeExec(calls, () => ({ stdout: lines })), 'img:1');
    const r = await new CodexRunner(sb, 'OPENAI_API_KEY', { OPENAI_API_KEY: 'k' }).run({ role: 'challenge', prompt: 'p', workdir: '/w', timeoutMs: 1, readOnly: true, model: 'gpt-5-codex' });
    const args = calls[0].args;
    assert.equal(args[args.indexOf('--model') + 1], 'gpt-5-codex');
    assert.equal(args.at(-1), '-', 'the prompt still comes on stdin');
    assert.deepEqual(r.usage, { inputTokens: 5, outputTokens: 7, model: 'gpt-5-codex' });
  });

  const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];
  const sent = async (make: (sb: Sandbox) => AgentRunner, o: { role: 'plan' | 'review' | 'challenge' | 'learn' | 'build'; readOnly: boolean; web?: { any: boolean; sites: string[] } }) => {
    const calls: Call[] = [];
    await make(new Sandbox(fakeExec(calls), 'img:1')).run({ prompt: 'p', workdir: '/w', timeoutMs: 1, ...o });
    return calls[0].args;
  };
  const claude = (sb: Sandbox) => new ClaudeCodeRunner(sb, 'K', { K: 'v' });
  const codex = (sb: Sandbox) => new CodexRunner(sb, 'K', { K: 'v' });

  it('starts or continues a saved session on each agent, and prices only the new turn', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-session-'));
    const run = async (make: (sb: Sandbox) => AgentRunner, stdout: string, resume: boolean, onId?: (id: string) => void) => {
      const calls: Call[] = [];
      const sb = new Sandbox(fakeExec(calls, () => ({ stdout })), 'img:1');
      const r = await make(sb).run({ role: 'plan', prompt: 'p', workdir: '/w', timeoutMs: 1, readOnly: true, model: 'm', session: { dir, id: 'S1', resume, prior: resume ? { costUsd: 0.29, inputTokens: 100, outputTokens: 10 } : {}, onId } });
      return { args: calls[0].args, r };
    };
    const claudeOut = '{"type":"result","result":"ok","is_error":false,"total_cost_usd":0.39,"usage":{"input_tokens":5,"output_tokens":2}}';
    const a = await run(claude, claudeOut, false);
    assert.equal(a.args[a.args.indexOf('--session-id') + 1], 'S1');
    assert.ok(a.args.includes('/masna/agent:mode=1777') && a.args.includes(`${dir}:/masna/agent/projects`));
    const b = await run(claude, claudeOut, true);
    assert.equal(b.args[b.args.indexOf('--resume') + 1], 'S1');
    assert.deepEqual([b.r.usage!.costUsd, b.r.sessionTotals], [0.1, { costUsd: 0.39 }]);

    const ids: string[] = [];
    const codexOut = ['{"type":"thread.started","thread_id":"T9"}', '{"type":"item.completed","item":{"type":"agent_message","text":"ok"}}', '{"type":"turn.completed","usage":{"input_tokens":150,"output_tokens":18}}'].join('\n');
    const c = await run(codex, codexOut, true, (id) => ids.push(id));
    assert.deepEqual(c.args.slice(c.args.indexOf('codex'), c.args.indexOf('codex') + 3), ['codex', 'exec', 'resume']);
    assert.deepEqual(c.args.slice(-2), ['S1', '-']);
    assert.deepEqual(ids, ['T9']);
    assert.deepEqual([c.r.usage!.inputTokens, c.r.usage!.outputTokens, c.r.sessionTotals], [50, 8, { inputTokens: 150, outputTokens: 18 }]);

    const d = await run((sb) => new OpenCodeRunner(sb, 'K', { K: 'v' }), '{"type":"text","part":{"text":"ok"}}', true);
    assert.equal(d.args[d.args.indexOf('--session') + 1], 'S1');
    assert.ok(d.args.includes(`${dir}:/masna/agent/opencode`));
  });

  it('asks for the five-minute cache for review and challenge runs only', async () => {
    const run = async (role: 'plan' | 'review' | 'challenge' | 'learn' | 'build') => {
      const calls: Call[] = [];
      const sb = new Sandbox(fakeExec(calls, () => ({ stdout: '{"type":"result","result":"1 finding","is_error":false}' })), 'img:1');
      const r = await claude(sb).run({ role, prompt: 'p', workdir: '/w', timeoutMs: 1, readOnly: role !== 'build' });
      return { set: calls[0].args.includes('FORCE_PROMPT_CACHING_5M'), value: calls[0].opts.env?.FORCE_PROMPT_CACHING_5M, output: r.output };
    };
    for (const role of ['review', 'challenge'] as const) assert.deepEqual(await run(role), { set: true, value: '1', output: '1 finding' }, `${role}: the setting is not blanked out of answers like a secret`);
    for (const role of ['plan', 'build', 'learn'] as const) assert.deepEqual(await run(role), { set: false, value: undefined, output: '1 finding' }, `${role}: keeps the default cache`);
  });

  it('gives codex exec an API key under the name it reads', async () => {
    const calls: Call[] = [];
    await new CodexRunner(new Sandbox(fakeExec(calls), 'img:1'), 'OPENAI_API_KEY', { OPENAI_API_KEY: 'sk-test' }).run({ role: 'review', prompt: 'p', workdir: '/w', timeoutMs: 1, readOnly: true });
    assert.equal(calls[0].opts.env!.CODEX_API_KEY, 'sk-test');
  });

  describe('notes to a working Codex agent', () => {
    /** A stand-in app server: answers every request, and `during` says what the turn does. */
    const run = async (during: (agent: AgentInput, say: (m: object) => void, server: { refuseSteer: boolean; steers: any[]; held?: boolean }) => void, o: Partial<RunOptions> = {}) => {
      const sent: any[] = [];
      const events: RunEventBody[] = [];
      const calls: Call[] = [];
      const server: { refuseSteer: boolean; steers: any[]; held?: boolean } = { refuseSteer: false, steers: [] };
      let agent!: AgentInput;
      let turns = 0;
      let ended = false;
      const exec: Exec = async (cmd, args, opts = {}) => {
        calls.push({ cmd, args, opts });
        const queue: object[] = [];
        let busy = false;
        const say = (m: object) => {
          queue.push(m);
          if (busy) return;
          busy = true;
          while (queue.length) opts.onStdout!(`${JSON.stringify(queue.shift())}\n`);
          busy = false;
        };
        opts.stdin!({
          write: (line) => {
            const m = JSON.parse(line);
            sent.push(m);
            if (m.method === 'thread/start' || m.method === 'thread/resume') say({ id: m.id, result: { thread: { id: 'T1' } } });
            else if (m.method === 'turn/start') say({ id: m.id, result: { turn: { id: `U${++turns}` } } });
            else if (m.method === 'turn/steer' && server.held) server.steers.push(m);
            else if (m.method === 'turn/steer' && server.refuseSteer) say({ id: m.id, error: { message: 'no active turn to steer' } });
            else if (m.method) m.id !== undefined && say({ id: m.id, result: {} });
          },
          end: () => void (ended = true),
        });
        during(agent, say, server);
        return { code: 0, stdout: '', stderr: '', timedOut: false };
      };
      const r = await new CodexRunner(new Sandbox(exec, 'img:1'), 'OPENAI_API_KEY', { OPENAI_API_KEY: 'sk-test' }).run({ role: 'build', prompt: 'build it', workdir: '/w', timeoutMs: 1, readOnly: false, onEvent: (e) => events.push(e), live: (a) => (agent = a), ...o });
      return { r, args: calls[0].args, sent, events, ended: () => ended, agent, methods: () => sent.map((m) => m.method) };
    };
    const answer = (text: string) => ({ method: 'item/completed', params: { item: { type: 'agentMessage', id: text, text } } });
    const over = (n = 1, status = 'completed') => ({ method: 'turn/completed', params: { turn: { id: `U${n}`, status } } });
    const read = (text: string) => ({ method: 'item/completed', params: { item: { type: 'userMessage', id: 'm', content: [{ type: 'text', text }] } } });
    const used = (inputTokens: number, outputTokens: number) => ({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { total: { inputTokens, outputTokens } } } });

    it('runs the app server, signs in with the key, and steers the working turn', async () => {
      const s = await run((agent, say, server) => {
        server.held = true;
        assert.equal(agent.send('use semicolons', false), true);
        say(read(server.steers[0].params.input[0].text));
        say({ id: server.steers[0].id, result: {} });
        say(answer('done'));
        say(used(5, 7));
        say(over());
      });
      assert.ok(s.args.includes('app-server') && !s.args.includes('exec'));
      assert.deepEqual(s.methods(), ['initialize', 'initialized', 'account/login/start', 'thread/start', 'turn/start', 'turn/steer']);
      assert.equal(s.sent[5].params.expectedTurnId, 'U1');
      assert.match(s.sent[5].params.input[0].text, /note from the person[\s\S]*use semicolons/);
      assert.ok(s.ended());
      assert.equal(s.agent.send('too late', false), false);
      assert.deepEqual([s.r.ok, s.r.output, s.r.usage], [true, 'done', { inputTokens: 5, outputTokens: 7 }]);
      assert.deepEqual(s.events.map((e) => e.type), ['say', 'result']);
      assert.ok(!JSON.stringify([s.r.raw, s.args]).includes('sk-test'));
    });

    it('stops the turn and starts one with the note', async () => {
      const s = await run((agent, say) => {
        agent.send('leave the schema alone', true);
        say(over(1, 'interrupted'));
        say(answer('redone'));
        say(over(2));
      });
      assert.deepEqual(s.methods().slice(5), ['turn/interrupt', 'turn/start']);
      assert.match(s.sent[6].params.input[0].text, /stopped you[\s\S]*leave the schema alone/);
      assert.deepEqual([s.r.ok, s.r.output], [true, 'redone']);
      assert.deepEqual(s.events.map((e) => e.type), ['say', 'result']);
    });

    it('gives a note the turn ended without in another turn', async () => {
      const s = await run((agent, say, server) => {
        server.refuseSteer = true;
        agent.send('one more thing', false);
        say(over(1));
        say(answer('done'));
        say(over(2));
      });
      assert.deepEqual(s.methods().slice(5), ['turn/steer', 'turn/start']);
      assert.deepEqual([s.r.ok, s.ended()], [true, true]);
    });

    it('keeps a note the stopped turn took and never read, and waits for that turn to end', async () => {
      const s = await run((agent, say, server) => {
        server.held = true;
        agent.send('first', false);
        agent.send('stop now', true);
        say({ id: server.steers[0].id, result: {} });
        assert.equal(server.steers.length, 1);
        say(over(1, 'interrupted'));
        say(answer('redone'));
        say(over(2));
      });
      assert.deepEqual(s.methods().slice(5), ['turn/steer', 'turn/interrupt', 'turn/start']);
      assert.match(s.sent.at(-1).params.input.map((i: any) => i.text).join(), /first[\s\S]*stop now/);
      assert.deepEqual([s.r.ok, s.r.output], [true, 'redone']);
    });

    it('takes no answer and no end from a sub-agent', async () => {
      const s = await run((_agent, say) => {
        const child = (m: { method: string; params: object }) => say({ method: m.method, params: { ...m.params, threadId: 'CHILD' } });
        say(answer('mine'));
        child(answer('the child'));
        child(used(9, 9));
        child(over(1));
        say(answer('mine at last'));
        say(over(1));
      });
      assert.deepEqual([s.r.ok, s.r.output, s.r.usage], [true, 'mine at last', null]);
      assert.deepEqual(s.events.map((e) => (e as { text?: string }).text).filter(Boolean), ['mine', 'mine at last']);
    });

    it('continues a session, and counts only this run\'s tokens', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-'));
      const s = await run(
        (_agent, say) => {
          say(answer('done'));
          say(used(150, 18));
          say(over());
        },
        { session: { dir, id: 'T1', resume: true, prior: { inputTokens: 100, outputTokens: 10 } } },
      );
      assert.ok(s.methods().includes('thread/resume'));
      assert.deepEqual([s.r.usage!.inputTokens, s.r.usage!.outputTokens, s.r.sessionTotals], [50, 8, { inputTokens: 150, outputTokens: 18 }]);
    });

    it('fails when the turn fails', async () => {
      const s = await run((_agent, say) => say({ method: 'turn/completed', params: { turn: { id: 'U1', status: 'failed', error: { message: 'out of credit' } } } }));
      assert.deepEqual([s.r.ok, s.r.output, s.ended()], [false, 'out of credit', true]);
    });
  });

  it('runs OpenCode through the notes driver, shows its steps, and ends it when nothing more will run', async () => {
    const sent: string[] = [];
    const events: RunEventBody[] = [];
    let agent!: AgentInput;
    let ended = false;
    const calls: Call[] = [];
    const out = ['{"type":"step_start","part":{}}', '{"type":"tool_use","part":{"id":"c1","tool":"shell","state":{"status":"completed","input":{"command":"ls"},"output":"a"}}}', '{"type":"text","part":{"text":"done"}}', '{"type":"step_finish","part":{"reason":"stop","cost":0.1,"tokens":{"input":5,"output":7}}}', '{"type":"masna_done"}'];
    const exec: Exec = async (cmd, args, opts = {}) => {
      calls.push({ cmd, args, opts });
      opts.stdin!({ write: (t) => void sent.push(t), end: () => void (ended = true) });
      assert.equal(agent.send('use semicolons', true), true);
      const stdout = `${out.join('\n')}\n`;
      opts.onStdout!(stdout);
      return { code: 0, stdout, stderr: '', timedOut: false };
    };
    const r = await new OpenCodeRunner(new Sandbox(exec, 'img:1'), 'K', { K: 'v' }).run({ role: 'build', prompt: 'build it', workdir: '/w', timeoutMs: 1, readOnly: false, model: 'a/b', onEvent: (e) => events.push(e), live: (x) => (agent = x) });
    assert.ok(calls[0].args.includes('node') && !calls[0].args.includes('--standalone'));
    const job = JSON.parse(calls[0].opts.input!);
    assert.deepEqual([job.prompt, job.args], ['build it', ['--format', 'json', '--model', 'a/b', '--auto']]);
    assert.match(job.session, /^ses_/);
    assert.deepEqual([JSON.parse(sent[0]).stop, /stopped you[\s\S]*use semicolons/.test(JSON.parse(sent[0]).note)], [true, true]);
    assert.deepEqual([ended, agent.send('too late', false)], [true, false]);
    assert.deepEqual([r.ok, r.output, r.usage!.outputTokens], [true, 'done', 7]);
    assert.deepEqual(events.map((e) => e.type), ['tool', 'tool_end', 'say', 'result']);
  });

  describe('notes to a working Claude Code agent', () => {
    const result = (o: object) => `${JSON.stringify({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 10 }, ...o })}\n`;
    /** Runs the agent with `during` acting while its container works; returns what went into its stdin. */
    const run = async (during: (agent: AgentInput, say: (line: string) => void) => void) => {
      const written: string[] = [];
      let ended = false;
      let agent!: AgentInput;
      const events: RunEventBody[] = [];
      const calls: Call[] = [];
      const exec: Exec = async (cmd, args, opts = {}) => {
        calls.push({ cmd, args, opts });
        written.push(opts.input ?? '');
        opts.stdin!({ write: (t) => void written.push(t), end: () => void (ended = true) });
        during(agent, (line) => opts.onStdout!(line));
        return { code: 0, stdout: '', stderr: '', timedOut: false };
      };
      const r = await claude(new Sandbox(exec, 'img:1')).run({ role: 'build', prompt: 'build it', workdir: '/w', timeoutMs: 1, readOnly: false, onEvent: (e) => events.push(e), live: (a) => (agent = a) });
      return { r, args: calls[0].args, lines: written.map((l) => JSON.parse(l)), ended: () => ended, agent, events };
    };

    it('takes the prompt and a note as messages, and ends when the agent answers', async () => {
      const s = await run((agent, say) => {
        assert.equal(agent.send('use semicolons', false), true);
        say(result({ result: 'done', total_cost_usd: 0.2 }));
      });
      assert.equal(after(s.args, '--input-format'), 'stream-json');
      assert.equal(s.lines[0].message.content, 'build it');
      assert.match(s.lines[1].message.content, /note from the person[\s\S]*use semicolons[\s\S]*answer in full/);
      assert.ok(s.ended());
      assert.equal(s.agent.send('too late', false), false);
      assert.deepEqual([s.r.ok, s.r.output, s.r.usage!.costUsd], [true, 'done', 0.2]);
    });

    it('interrupts before the message, and the cut turn is not a failure', async () => {
      const s = await run((agent, say) => {
        agent.send('leave the schema alone', true);
        say(result({ subtype: 'error_during_execution', is_error: true, total_cost_usd: 0.1 }));
        say(result({ result: 'done', total_cost_usd: 0.3 }));
      });
      assert.deepEqual([s.lines[1].type, s.lines[1].request.subtype, s.lines[2].type], ['control_request', 'interrupt', 'user']);
      assert.ok(s.ended());
      assert.deepEqual([s.r.ok, s.r.output, s.r.usage!.costUsd, s.r.usage!.outputTokens], [true, 'done', 0.3, 20]);
      assert.deepEqual(s.events.filter((e) => e.type === 'result').map((e) => (e as { ok: boolean }).ok), [true]);
    });
  });

  it('gives a Claude Code planner or reviewer reading and the web, and no tool that edits or runs', async () => {
    for (const role of ['plan', 'review', 'challenge'] as const) {
      const args = await sent(claude, { role, readOnly: true });
      assert.equal(after(args, '--tools'), 'Read,Grep,Glob,WebSearch,WebFetch', 'the only tools there are');
      const allowed = after(args, '--allowedTools').split(',');
      assert.ok(allowed.includes('WebSearch') && allowed.includes('WebFetch(domain:pypi.org)') && !allowed.includes('WebFetch'), 'pages on trusted sites only');
      assert.ok(args.includes('--strict-mcp-config'));
      assert.ok(args.includes('/w:/work:ro'), 'the working copy cannot be written');
    }
    const learn = await sent(claude, { role: 'learn', readOnly: true });
    assert.equal(after(learn, '--tools'), 'Read,Grep,Glob', 'only the planner and reviewers go on the web');
  });

  it('looks at the address for official pages, unless the project allows any site', async () => {
    const trusted = await sent(claude, { role: 'plan', readOnly: true, web: { any: false, sites: ['docs.acme.dev'] } });
    assert.ok(after(trusted, '--allowedTools').split(',').includes('WebFetch(domain:docs.acme.dev)'));
    assert.equal(JSON.parse(after(trusted, '--settings')).hooks.PreToolUse[0].matcher, 'WebFetch');
    const open = await sent(claude, { role: 'plan', readOnly: true, web: { any: true, sites: [] } });
    assert.ok(after(open, '--allowedTools').split(',').includes('WebFetch'));
    assert.ok(!open.includes('--settings'));
  });


  it('takes Codex\'s shell away from a planner or reviewer, and gives it a file reader instead', async () => {
    const args = await sent(codex, { role: 'review', readOnly: true });
    const config = args.filter((_, i) => args[i - 1] === '-c');
    for (const off of ['features.shell_tool=false', 'features.unified_exec=false', 'features.code_mode_host=false', 'features.multi_agent=false']) assert.ok(config.includes(off), off);
    assert.ok(config.includes('mcp_servers.files.command="node"'));
    assert.ok(config.some((c) => c.startsWith('mcp_servers.files.args=["-e",')));
    assert.ok(config.includes('web_search="live"'));
    assert.ok(config.some((c) => c.startsWith('tools.web_search={allowed_domains=[') && c.includes('"pypi.org"')));
    assert.ok(args.includes('/w:/work:ro'));
    assert.equal(args.at(-1), '-');
    const calls: Call[] = [];
    await codex(new Sandbox(fakeExec(calls), 'img:1')).run({ role: 'review', prompt: 'p', workdir: '/w', timeoutMs: 1, readOnly: true });
    assert.match(calls[0].opts.input!, /no shell[\s\S]*\n\np$/);
    const learn = await sent(codex, { role: 'learn', readOnly: true });
    assert.ok(learn.includes('web_search="disabled"'));
    const build = await sent(codex, { role: 'build', readOnly: false });
    assert.ok(!build.some((a) => a.startsWith('features.') || a.startsWith('mcp_servers.')) && build.includes('/w:/work'), 'a builder keeps its shell');
  });

  it('marks a Claude Code error result as failed', async () => {
    const sb = new Sandbox(fakeExec([], () => ({ stdout: '{"result":"Invalid API key","is_error":true}' })), 'img:1');
    const r = await new ClaudeCodeRunner(sb, 'K', { K: 'v' }).run({ role: 'plan', prompt: 'p', workdir: '/w', timeoutMs: 1, readOnly: true });
    assert.equal(r.ok, false);
  });

  it('reads the last agent message and usage from Codex JSON lines', async () => {
    const lines = [
      { type: 'item.completed', item: { type: 'agent_message', text: 'first' } },
      { type: 'item.completed', item: { type: 'agent_message', text: 'final answer' } },
      { type: 'turn.completed', usage: { input_tokens: 5, output_tokens: 7 } },
    ].map((l) => JSON.stringify(l)).join('\n');
    const calls: Call[] = [];
    const sb = new Sandbox(fakeExec(calls, () => ({ stdout: lines })), 'img:1');
    const r = await new CodexRunner(sb, 'OPENAI_API_KEY', { OPENAI_API_KEY: 'k' }).run({ role: 'review', prompt: 'p', workdir: '/w', timeoutMs: 1, readOnly: true });
    assert.deepEqual([r.ok, r.output, r.usage], [true, 'final answer', { inputTokens: 5, outputTokens: 7 }]);
    assert.ok(calls[0].args.includes('exec'));
  });
});

describe('git workspace', () => {
  it('clones with the token in the environment only and leaves no credential behind', async () => {
    const calls: Call[] = [];
    const ws = new Workspace(fakeExec(calls));
    await ws.clone({ apiUrl: 'https://api.github.com', repo: 'acme/web', branch: 'main', token: 'ghp_SECRET', dir: '/w/repo' });
    for (const c of calls) assert.ok(!c.args.join(' ').includes('ghp_SECRET'), `token on argv: ${c.args.join(' ')}`);
    const clone = calls.find((c) => c.args.includes('clone'))!;
    assert.ok(Object.values(clone.opts.env ?? {}).some((v) => String(v).includes('Authorization')));
    assert.ok(clone.args.includes('https://github.com/acme/web.git'));
  });

  it('only ever pushes masna/* branches', async () => {
    const ws = new Workspace(fakeExec([]));
    await assert.rejects(ws.push({ apiUrl: 'https://api.github.com', repo: 'acme/web', dir: '/w', branch: 'main', token: 't' }), /masna\//);
    await assert.rejects(ws.push({ apiUrl: 'https://api.github.com', repo: 'acme/web', dir: '/w', branch: 'factory/ENG-1-x', token: 't' }), /masna\//);
    await assert.doesNotReject(ws.push({ apiUrl: 'https://api.github.com', repo: 'acme/web', dir: '/w', branch: 'masna/ENG-1-x', token: 't' }));
  });

  it('maps GitHub Enterprise API URLs to git URLs', () => {
    assert.equal(gitUrl('https://api.github.com', 'a/b'), 'https://github.com/a/b.git');
    assert.equal(gitUrl('https://ghe.example.com/api/v3', 'a/b'), 'https://ghe.example.com/a/b.git');
  });
});
