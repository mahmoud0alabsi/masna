import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { claudeEvents, codexEvents, lineSplitter, redactor } from '../src/agents/events.ts';
import { ClaudeCodeRunner, CodexRunner, realExec, Sandbox, type Exec } from '../src/agents/runner.ts';
import { appendRunEvent, readRunEvents, RunRecorder } from '../src/agents/run-log.ts';
import type { RunEvent } from '../src/api/types.ts';

const line = (v: unknown) => JSON.stringify(v);
const assistant = (content: unknown[], parent: string | null = null) => line({ type: 'assistant', parent_tool_use_id: parent, message: { content } });
const toolResult = (id: string, content: unknown, isError = false) => line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } });
const RESULT = line({ type: 'result', subtype: 'success', is_error: false, result: 'done', total_cost_usd: 0.07, usage: { input_tokens: 10, output_tokens: 5 } });

const run = (t: (l: string) => unknown[], lines: string[]) => lines.flatMap((l) => t(l)) as any[];

describe('claude stream', () => {
  it('turns thinking, text and tools into events, with paths relative to the working copy', () => {
    const out = run(claudeEvents(), [
      line({ type: 'system', subtype: 'init', model: 'claude-x' }),
      assistant([{ type: 'thinking', thinking: 'Read first.' }]),
      assistant([{ type: 'thinking', thinking: '' }]),
      assistant([{ type: 'text', text: 'Starting.' }]),
      assistant([{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/work/src/a.ts' } }]),
      toolResult('t1', 'one\ntwo'),
      assistant([{ type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: '/work/src/a.ts', old_string: 'a\nb\nc', new_string: 'a\nB\nB2\nc' } }]),
      toolResult('t2', 'ok'),
      assistant([{ type: 'tool_use', id: 't3', name: 'Bash', input: { command: 'npm test' } }]),
      toolResult('t3', [{ type: 'text', text: '1 failed' }], true),
      RESULT,
      'not json',
    ]);
    assert.deepEqual(out.map((e) => e.type), ['model', 'think', 'say', 'tool', 'tool_end', 'tool', 'tool_end', 'tool', 'tool_end', 'result']);
    const [, , , read, readEnd, edit, , bash, bashEnd, result] = out;
    assert.deepEqual([read.tool, read.target], ['read', 'src/a.ts']);
    assert.equal(readEnd.lines, 2);
    assert.deepEqual([edit.tool, edit.added, edit.removed], ['edit', 2, 1]);
    assert.equal(edit.diff, ' a\n-b\n+B\n+B2\n c');
    assert.deepEqual([bash.tool, bash.target], ['run', 'npm test']);
    assert.deepEqual([bashEnd.ok, bashEnd.output], [false, '1 failed']);
    assert.deepEqual([result.ok, result.costUsd, result.tokens], [true, 0.07, 15]);
  });

  it('keeps a to-do list from TodoWrite and from TaskCreate/TaskUpdate, and leaves out a helper\'s own steps', () => {
    const old = run(claudeEvents(), [assistant([{ type: 'tool_use', id: 'a', name: 'TodoWrite', input: { todos: [{ content: 'One', status: 'completed' }, { content: 'Two', status: 'in_progress' }] } }]), toolResult('a', 'ok')]);
    assert.deepEqual(old, [{ type: 'todo', items: [{ text: 'One', status: 'done' }, { text: 'Two', status: 'doing' }] }]);
    const t = claudeEvents();
    const out = run(t, [
      assistant([{ type: 'tool_use', id: 'c', name: 'TaskCreate', input: { subject: 'Helpers' } }]),
      toolResult('c', 'Task #7 created successfully: Helpers'),
      assistant([{ type: 'tool_use', id: 'u', name: 'TaskUpdate', input: { taskId: '7', status: 'completed' } }]),
      toolResult('u', 'ok'),
      assistant([{ type: 'tool_use', id: 'x', name: 'Read', input: { file_path: 'x' } }], 'parent'),
    ]);
    assert.deepEqual(out.map((e) => e.type), ['todo', 'todo']);
    assert.deepEqual(out.at(-1).items, [{ text: 'Helpers', status: 'done' }]);
  });
});

describe('codex stream', () => {
  it('turns items into events: commands start and end, file changes arrive done', () => {
    const item = (type: string, i: Record<string, unknown>) => line({ type, item: i });
    const out = run(codexEvents(), [
      item('item.completed', { id: '0', type: 'reasoning', text: '**Plan**' }),
      item('item.started', { id: '1', type: 'command_execution', command: 'bash -lc ls', status: 'in_progress' }),
      item('item.completed', { id: '1', type: 'command_execution', command: 'bash -lc ls', aggregated_output: 'a\nb', exit_code: 0, status: 'completed' }),
      item('item.completed', { id: '2', type: 'file_change', changes: [{ path: '/work/x.ts', kind: 'update' }], status: 'completed' }),
      item('item.updated', { id: '3', type: 'todo_list', items: [{ text: 'A', completed: true }] }),
      item('item.completed', { id: '4', type: 'agent_message', text: 'Done.' }),
      line({ type: 'turn.completed', usage: { input_tokens: 3, output_tokens: 4 } }),
    ]);
    assert.deepEqual(out.map((e) => e.type), ['think', 'tool', 'tool_end', 'tool', 'tool_end', 'todo', 'say', 'result']);
    assert.deepEqual([out[1].tool, out[1].target, out[2].ok, out[2].output], ['run', 'bash -lc ls', true, 'a\nb']);
    assert.deepEqual([out[3].tool, out[3].target], ['edit', 'x.ts']);
    assert.equal(out.at(-1).tokens, 7);
  });
});

describe('secrets and lines', () => {
  it('hides the credential and token shapes, plain or inside JSON', () => {
    const hide = redactor(['my"secret\\value-123']);
    const text = `a my"secret\\value-123 b ${JSON.stringify('my"secret\\value-123')} sk-ant-oat01-abcdefghijklmnop ghp_abcdefghijklmnopqrstuvwx`;
    const out = hide(text);
    assert.ok(!out.includes('secret') && !out.includes('sk-ant-oat01-abc') && !out.includes('ghp_abc'), out);
  });

  it('splits chunks into whole lines and flushes the rest', () => {
    const got: string[] = [];
    const s = lineSplitter((l) => got.push(l));
    s.push('a\nb');
    s.push('c\n\nd');
    s.flush();
    assert.deepEqual(got, ['a', 'bc', 'd']);
  });

  it('realExec does not split a multibyte character between chunks', async () => {
    let seen = '';
    const r = await realExec(process.execPath, ['-e', 'process.stdout.write(Buffer.from([0o331])); setTimeout(() => process.stdout.write(Buffer.from([0o205])), 100)'], { onStdout: (c) => (seen += c) });
    assert.equal(r.stdout, 'م');
    assert.equal(seen, 'م');
  });
});

describe('runners stream events', () => {
  const sbWith = (stdout: string, chunks = true, seen: string[][] = []): Sandbox => {
    const exec: Exec = async (_cmd, args, opts = {}) => {
      seen.push(args);
      if (chunks) for (let i = 0; i < stdout.length; i += 7) opts.onStdout?.(stdout.slice(i, i + 7));
      return { code: 0, stdout: chunks ? '' : stdout, stderr: '', timedOut: false };
    };
    return new Sandbox(exec, 'img');
  };
  const base = { role: 'build' as const, prompt: 'p', workdir: '/w', timeoutMs: 1000, readOnly: false };

  it('claude: reads the result from the stream even when the captured output was cut, and redacts', async () => {
    const events: any[] = [];
    const seen: string[][] = [];
    const stdout = `${assistant([{ type: 'text', text: 'key is tok-123456789' }])}\n${RESULT}\n`;
    const r = await new ClaudeCodeRunner(sbWith(stdout, true, seen), 'CLAUDE_CODE_OAUTH_TOKEN', { CLAUDE_CODE_OAUTH_TOKEN: 'tok-123456789' }).run({ ...base, onEvent: (e) => events.push(e) });
    assert.equal(r.ok, true);
    assert.equal(r.output, 'done');
    assert.equal(events[0].text, 'key is [hidden]');
    const cmd = seen[0].join(' ');
    assert.ok(cmd.includes('--output-format stream-json --verbose --thinking-display summarized'), cmd);
  });

  it('claude: an older CLI without --thinking-display is run again without it', async () => {
    const seen: string[][] = [];
    const exec: Exec = async (_c, args) => {
      seen.push(args);
      return args.includes('--thinking-display')
        ? { code: 1, stdout: '', stderr: "error: unknown option '--thinking-display'", timedOut: false }
        : { code: 0, stdout: RESULT, stderr: '', timedOut: false };
    };
    const r = await new ClaudeCodeRunner(new Sandbox(exec, 'img'), 'T', {}).run(base);
    assert.equal(r.ok, true);
    assert.equal(seen.length, 2);
  });

  it('codex: events and the answer', async () => {
    const events: any[] = [];
    const stdout = `${line({ type: 'item.completed', item: { id: '1', type: 'agent_message', text: 'hi' } })}\n`;
    const r = await new CodexRunner(sbWith(stdout), 'OPENAI_API_KEY', {}).run({ ...base, onEvent: (e) => events.push(e) });
    assert.equal(r.output, 'hi');
    assert.deepEqual(events.map((e) => e.type), ['say']);
  });
});

describe('run log', () => {
  const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'runlog-'));

  it('writes events as they come and reads them from where the reader stopped, whole lines only', () => {
    const file = path.join(dir(), 'runs', '1.events.jsonl');
    const rec = new RunRecorder(file);
    rec.add({ type: 'say', text: 'one' });
    const a = readRunEvents(file, 0)!;
    assert.equal(a.events.length, 1);
    assert.ok(a.events[0].at);
    rec.add({ type: 'say', text: 'two' });
    fs.appendFileSync(file, '{"type":"say","te');
    const b = readRunEvents(file, a.next)!;
    assert.deepEqual(b.events.map((e: any) => e.text), ['two']);
    assert.deepEqual(readRunEvents(file, b.next)!.events, []);
    assert.equal(readRunEvents(path.join(dir(), 'none'), 0), null);
  });

  it('stops growing at its limit and says so once; a long text is cut', () => {
    const file = path.join(dir(), 'big.jsonl');
    const rec = new RunRecorder(file, 2000);
    rec.add({ type: 'say', text: 'x'.repeat(100_000) });
    for (let i = 0; i < 50; i++) rec.add({ type: 'say', text: 'y'.repeat(100) });
    const all = readRunEvents(file, 0)!.events as RunEvent[];
    assert.ok(fs.statSync(file).size < 25_000);
    assert.equal(all.filter((e) => e.type === 'cut').length, 1);
  });

  it('a write that fails never stops the run', () => {
    assert.doesNotThrow(() => appendRunEvent('/proc/nope/x.jsonl', { type: 'say', text: 'a', at: '' }));
  });
});
