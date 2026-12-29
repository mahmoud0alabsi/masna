// What a running agent says on stdout (Claude Code's stream-json, Codex's --json), turned into one
// list of events the dashboard can show. Everything here is untrusted output: it is cut to size,
// secrets are blanked, and the dashboard shows it as plain text only.

import type { RunEventBody, RunTodo, RunTool } from '../api/types.ts';

/** Turns one line of an agent's output into events. Lines that are not JSON give none. */
export type Translate = (line: string) => RunEventBody[];

const HIDDEN = '[hidden]';
const TOKEN_SHAPES = /\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|lin_api_[A-Za-z0-9]{20,})/g;

/** Blanks the given secret values (also as they look inside JSON) and anything shaped like a token. */
export function redactor(secrets: string[]): (text: string) => string {
  const all = [...new Set(secrets.filter((s) => s.length >= 8).flatMap((s) => [s, JSON.stringify(s).slice(1, -1)]))];
  return (text) => {
    let out = text;
    for (const s of all) out = out.split(s).join(HIDDEN);
    return out.replace(TOKEN_SHAPES, HIDDEN);
  };
}

export function lineSplitter(onLine: (line: string) => void): { push(chunk: string): void; flush(): void } {
  let rest = '';
  return {
    push(chunk) {
      const parts = (rest + chunk).split('\n');
      rest = parts.pop()!;
      for (const l of parts) if (l) onLine(l);
    },
    flush() {
      if (rest) onLine(rest);
      rest = '';
    },
  };
}

/** Paths inside the agent's container, as the repository knows them. */
const rel = (p: unknown): string => String(p ?? '').replace(/^\/work\//, '');

const json = (line: string): any => {
  try {
    const v = JSON.parse(line);
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
};

const linesOf = (s: string): string[] => (s === '' ? [] : s.replace(/\n$/, '').split('\n'));

/** A small diff of one replacement: what is the same at both ends stays as context. */
function diffOf(before: string, after: string): { added: number; removed: number; diff: string } {
  const a = linesOf(before);
  const b = linesOf(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const gone = a.slice(head, a.length - tail);
  const came = b.slice(head, b.length - tail);
  const diff = [
    ...a.slice(Math.max(0, head - 2), head).map((l) => ` ${l}`),
    ...gone.map((l) => `-${l}`),
    ...came.map((l) => `+${l}`),
    ...a.slice(a.length - tail, a.length - tail + 2).map((l) => ` ${l}`),
  ].join('\n');
  return { added: came.length, removed: gone.length, diff };
}

const textOf = (content: unknown): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((c: any) => (c?.type === 'text' ? String(c.text) : '')).join('') : '';

const todoStatus = (s: unknown): RunTodo['status'] => (s === 'completed' ? 'done' : s === 'in_progress' ? 'doing' : 'todo');

function claudeTool(name: string, input: any): { tool: RunTool; target: string; added?: number; removed?: number; diff?: string } {
  switch (name) {
    case 'Read':
      return { tool: 'read', target: rel(input.file_path) };
    case 'Edit':
      return { tool: 'edit', target: rel(input.file_path), ...diffOf(String(input.old_string ?? ''), String(input.new_string ?? '')) };
    case 'MultiEdit': {
      const all = (Array.isArray(input.edits) ? input.edits : []).map((e: any) => diffOf(String(e?.old_string ?? ''), String(e?.new_string ?? '')));
      return { tool: 'edit', target: rel(input.file_path), added: all.reduce((n: number, d: any) => n + d.added, 0), removed: all.reduce((n: number, d: any) => n + d.removed, 0), diff: all.map((d: any) => d.diff).join('\n') };
    }
    case 'Write':
      return { tool: 'write', target: rel(input.file_path), ...diffOf('', String(input.content ?? '')) };
    case 'Bash':
      return { tool: 'run', target: String(input.command ?? '') };
    case 'Grep':
    case 'Glob':
      return { tool: 'search', target: `${input.pattern ?? ''}${input.path ? ` in ${rel(input.path)}` : ''}` };
    default:
      return { tool: 'other', target: String(input.description ?? input.url ?? input.query ?? '') };
  }
}

/** `claude -p --output-format stream-json --verbose`: whole messages, then each tool's result. */
export function claudeEvents(): Translate {
  const todos = new Map<string, RunTodo>();
  const creating = new Map<string, string>(); // tool_use id -> the key its to-do is filed under
  const quiet = new Set<string>(); // to-do tools: their results are not steps
  let created = 0;
  const list = (): RunEventBody => ({ type: 'todo', items: [...todos.values()].map((t) => ({ ...t })) });

  return (line) => {
    const m = json(line);
    // A helper agent's own steps carry its parent's id; the parent's call to it is already shown.
    if (!m || m.parent_tool_use_id) return [];
    const out: RunEventBody[] = [];
    if (m.type === 'system' && m.subtype === 'init' && m.model) out.push({ type: 'model', model: String(m.model) });
    const content = Array.isArray(m.message?.content) ? m.message.content : [];
    if (m.type === 'assistant') {
      for (const c of content) {
        if (c.type === 'thinking' && c.thinking) out.push({ type: 'think', text: String(c.thinking) });
        if (c.type === 'text' && c.text) out.push({ type: 'say', text: String(c.text) });
        if (c.type !== 'tool_use') continue;
        const input = c.input ?? {};
        if (c.name === 'TodoWrite') {
          quiet.add(c.id);
          todos.clear();
          (Array.isArray(input.todos) ? input.todos : []).forEach((t: any, i: number) => todos.set(String(i), { text: String(t?.content ?? ''), status: todoStatus(t?.status) }));
          out.push(list());
        } else if (c.name === 'TaskCreate') {
          quiet.add(c.id);
          const key = String(++created);
          creating.set(c.id, key);
          todos.set(key, { text: String(input.subject ?? ''), status: 'todo' });
          out.push(list());
        } else if (c.name === 'TaskUpdate') {
          quiet.add(c.id);
          const t = todos.get(String(input.taskId));
          if (input.status === 'deleted') todos.delete(String(input.taskId));
          else if (t) {
            if (input.status) t.status = todoStatus(input.status);
            if (input.subject) t.text = String(input.subject);
          }
          out.push(list());
        } else out.push({ type: 'tool', id: String(c.id), name: String(c.name), ...claudeTool(String(c.name), input) });
      }
    }
    if (m.type === 'user') {
      for (const c of content) {
        if (c.type !== 'tool_result') continue;
        const id = String(c.tool_use_id);
        const text = textOf(c.content);
        const key = creating.get(id);
        const real = /Task #(\d+)/.exec(text)?.[1];
        if (key && real && real !== key && todos.has(key)) {
          todos.set(real, todos.get(key)!);
          todos.delete(key);
        }
        if (quiet.has(id)) continue;
        out.push({ type: 'tool_end', id, ok: !c.is_error, output: text, lines: linesOf(text).length });
      }
    }
    if (m.type === 'result') {
      const tokens = (Number(m.usage?.input_tokens) || 0) + (Number(m.usage?.output_tokens) || 0);
      out.push({
        type: 'result', ok: !m.is_error, ...(m.result ? { text: String(m.result) } : {}),
        ...(typeof m.total_cost_usd === 'number' ? { costUsd: m.total_cost_usd } : {}), ...(tokens ? { tokens } : {}),
      });
    }
    return out;
  };
}

/** `codex exec --json`: one line per item, started and completed. */
export function codexEvents(): Translate {
  const open = new Set<string>();
  return (line) => {
    const m = json(line);
    if (!m) return [];
    if (m.type === 'error' || m.type === 'turn.failed') return [{ type: 'error', text: String(m.message ?? m.error?.message ?? 'Codex failed') }];
    if (m.type === 'turn.completed') {
      const tokens = (Number(m.usage?.input_tokens) || 0) + (Number(m.usage?.output_tokens) || 0);
      return [{ type: 'result', ok: true, ...(tokens ? { tokens } : {}) }];
    }
    const it = m.item;
    if (!it || !String(m.type).startsWith('item.')) return [];
    const done = m.type === 'item.completed';
    const id = String(it.id);
    if (it.type === 'todo_list') return [{ type: 'todo', items: (Array.isArray(it.items) ? it.items : []).map((t: any) => ({ text: String(t?.text ?? ''), status: t?.completed ? 'done' : 'todo' })) }];
    if (it.type === 'agent_message') return done && it.text ? [{ type: 'say', text: String(it.text) }] : [];
    if (it.type === 'reasoning') return done && it.text ? [{ type: 'think', text: String(it.text) }] : [];
    if (it.type === 'error') return done ? [{ type: 'error', text: String(it.message ?? 'error') }] : [];

    const failed = it.status === 'failed' || (typeof it.exit_code === 'number' && it.exit_code !== 0);
    let start: Extract<RunEventBody, { type: 'tool' }> | null = null;
    if (it.type === 'command_execution') start = { type: 'tool', id, tool: 'run', name: 'command', target: String(it.command ?? '') };
    else if (it.type === 'file_change') start = { type: 'tool', id, tool: 'edit', name: 'file_change', target: (Array.isArray(it.changes) ? it.changes : []).map((c: any) => rel(c?.path)).join(', ') };
    else if (it.type === 'web_search') start = { type: 'tool', id, tool: 'search', name: 'web_search', target: String(it.query ?? '') };
    else if (it.type === 'mcp_tool_call') start = { type: 'tool', id, tool: 'other', name: `${it.server}: ${it.tool}`, target: '' };
    if (!start) return [];
    const out: RunEventBody[] = [];
    if (!open.has(id)) out.push(start);
    open.add(id);
    if (done) {
      const text = String(it.aggregated_output ?? '');
      out.push({ type: 'tool_end', id, ok: !failed, ...(text ? { output: text, lines: linesOf(text).length } : {}) });
    }
    return out;
  };
}

const OPENCODE_TOOLS: Record<string, RunTool> = { shell: 'run', bash: 'run', read: 'read', edit: 'edit', write: 'edit', apply_patch: 'edit', patch: 'edit', glob: 'search', grep: 'search', websearch: 'search' };

/** `opencode run --format json`: one line per part, a tool's once it has finished. */
export function openCodeEvents(): Translate {
  let tokens = 0;
  return (line) => {
    const m = json(line);
    if (!m) return [];
    if (m.type === 'error') return [{ type: 'error', text: String(m.error?.data?.message ?? m.error?.message ?? m.error?.name ?? 'OpenCode failed') }];
    const part = m.part;
    if (!part) return [];
    if (m.type === 'text') return part.text ? [{ type: 'say', text: String(part.text) }] : [];
    if (m.type === 'reasoning') return part.text ? [{ type: 'think', text: String(part.text) }] : [];
    if (m.type === 'step_finish') {
      const t = part.tokens ?? {};
      tokens += (Number(t.input) || 0) + (Number(t.cache?.read) || 0) + (Number(t.cache?.write) || 0) + (Number(t.output) || 0) + (Number(t.reasoning) || 0);
      // A step that ends in tool calls has more to come.
      return part.reason === 'stop' ? [{ type: 'result', ok: true, ...(tokens ? { tokens } : {}) }] : [];
    }
    if (m.type !== 'tool_use') return [];
    const id = String(part.id ?? part.partID);
    const name = String(part.tool);
    const input = part.state?.input ?? {};
    const output = String(part.state?.output ?? part.state?.error ?? '');
    return [
      { type: 'tool', id, tool: OPENCODE_TOOLS[name] ?? 'other', name, target: rel(input.command ?? input.filePath ?? input.path ?? input.pattern ?? input.query ?? input.url) },
      { type: 'tool_end', id, ok: part.state?.status !== 'error', ...(output ? { output, lines: linesOf(output).length } : {}) },
    ];
  };
}
