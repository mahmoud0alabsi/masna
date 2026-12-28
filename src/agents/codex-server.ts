// Codex through its app server (`codex app-server`, JSON-RPC lines on stdin and stdout), for a run that
// can be given a note while it works: `codex exec` reads nothing after its prompt. Both keep the same
// session files, so either one continues a conversation the other started. OpenAI calls this interface
// experimental.

import { codexEvents, type Translate } from './events.ts';

/** Notifications of text as it is typed: nothing reads them, and they would swamp the run's output. */
const UNREAD = [
  'item/agentMessage/delta', 'item/plan/delta', 'item/reasoning/summaryTextDelta', 'item/reasoning/summaryPartAdded', 'item/reasoning/textDelta',
  'item/commandExecution/outputDelta', 'item/fileChange/outputDelta', 'command/exec/outputDelta', 'process/outputDelta',
];

export interface CodexTurn {
  prompt: string;
  /** Picture files inside the container. */
  images: string[];
  model?: string | null;
  /** The session to continue. */
  resume?: string;
  /** Signs in with this key: the app server takes it from no environment variable. */
  apiKey?: string;
  onThread?: (id: string) => void;
}

export interface CodexPipe {
  write(data: string): void;
  end(): void;
}

/** One conversation with the app server: what it is told, and what came of it. */
export function codexConversation(t: CodexTurn) {
  let pipe: CodexPipe | null = null;
  let nextId = 0;
  const waiting = new Map<number, (reply: any) => void>();
  let thread = '';
  /** The turn at work, and whether one has been asked for and not yet started. */
  let turn = '';
  let starting = true;
  /** The working turn was asked to stop and has not ended yet. */
  let stopping = false;
  /** Notes not yet given to Codex. */
  const queue: { text: string; stop: boolean }[] = [];
  /** Notes added to the working turn that it has not read, and how many of those are unanswered. */
  const unread: { text: string; stop: boolean }[] = [];
  let steering = 0;
  const result: { output: string; error: string; tokens: { inputTokens: number; outputTokens: number } | null; done: boolean } = { output: '', error: '', tokens: null, done: false };

  const post = (message: object) => pipe?.write(`${JSON.stringify(message)}\n`);
  const call = (method: string, params: object, then: (reply: any) => void) => {
    waiting.set(++nextId, then);
    post({ id: nextId, method, params });
  };
  const close = () => {
    pipe?.end();
    pipe = null;
  };
  const fail = (reply: any) => {
    result.error = String(reply?.error?.message ?? 'Codex failed');
    close();
  };
  const words = (text: string) => ({ type: 'text', text, text_elements: [] });

  const startTurn = (input: object[]) => {
    starting = true;
    call('turn/start', { threadId: thread, input }, (reply) => {
      if (reply.error) fail(reply);
      else started(String(reply.result.turn.id));
    });
  };
  const started = (id: string) => {
    if (!starting) return;
    starting = false;
    turn = id;
    give();
  };
  /** Hands the working turn what is queued: added to it, or, for a stop, by ending it first. */
  const give = () => {
    if (!turn || stopping || !queue.length) return;
    if (queue.some((n) => n.stop)) {
      // The notes stay queued: they open the next turn, once this one has ended.
      stopping = true;
      call('turn/interrupt', { threadId: thread, turnId: turn }, () => {});
      return;
    }
    for (const note of queue.splice(0)) {
      steering++;
      unread.push(note);
      call('turn/steer', { threadId: thread, expectedTurnId: turn, input: [words(note.text)] }, (reply) => {
        steering--;
        // The turn ended before the note reached it: the next one gets it.
        const at = unread.indexOf(note);
        if (reply.error && at >= 0) queue.push(...unread.splice(at, 1));
        settle();
      });
    }
  };
  /** With no turn at work: starts one for what is left over, or ends the conversation. */
  const settle = () => {
    if (turn || starting || !pipe) return;
    if (queue.length) startTurn(queue.splice(0).map((n) => words(n.text)));
    else if (!steering) {
      result.done = true;
      close();
    }
  };

  const open = () => {
    const params = { approvalPolicy: 'never', sandbox: 'danger-full-access', cwd: '/work', ...(t.model ? { model: t.model } : {}) };
    const begin = () =>
      call(t.resume ? 'thread/resume' : 'thread/start', t.resume ? { threadId: t.resume, ...params } : params, (reply) => {
        if (reply.error) return fail(reply);
        thread = String(reply.result.thread.id);
        t.onThread?.(thread);
        startTurn([words(t.prompt), ...t.images.map((path) => ({ type: 'localImage', path }))]);
      });
    const clientInfo = { name: 'masna', title: 'Masna', version: '1' };
    call('initialize', { clientInfo, capabilities: { experimentalApi: false, requestAttestation: false, optOutNotificationMethods: UNREAD } }, (reply) => {
      if (reply.error) return fail(reply);
      post({ method: 'initialized' });
      if (!t.apiKey) return begin();
      call('account/login/start', { type: 'apiKey', apiKey: t.apiKey }, (r) => (r.error ? fail(r) : begin()));
    });
  };

  return {
    result,
    /** The process is up: `opened` is its stdin. */
    open(opened: CodexPipe) {
      pipe = opened;
      open();
    },
    /** One line of its stdout. */
    line(line: string) {
      let m: any;
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      if (m.method === undefined) {
        const then = waiting.get(m.id);
        waiting.delete(m.id);
        then?.(m);
        return;
      }
      // Something asked of the client, which has nobody to ask: refused, so the run does not wait.
      if (m.id !== undefined) return void post({ id: m.id, error: { code: -32601, message: 'Masna cannot answer this' } });
      const p = m.params ?? {};
      // A sub-agent of the run works in a thread of its own, with its own turns and answers.
      if (p.threadId && thread && p.threadId !== thread) return;
      if (m.method === 'item/completed' && p.item?.type === 'userMessage') {
        const at = unread.findIndex((n) => p.item.content?.[0]?.text === n.text);
        if (at >= 0) unread.splice(at, 1);
      }
      if (m.method === 'turn/started') started(String(p.turn?.id));
      else if (m.method === 'item/completed' && p.item?.type === 'agentMessage') result.output = String(p.item.text ?? '');
      else if (m.method === 'thread/tokenUsage/updated') result.tokens = { inputTokens: p.tokenUsage.total.inputTokens, outputTokens: p.tokenUsage.total.outputTokens };
      else if (m.method === 'error' && !p.willRetry) result.error = String(p.error?.message ?? 'Codex failed');
      else if (m.method === 'turn/completed') {
        if (turn && p.turn?.id !== turn) return;
        turn = '';
        starting = false;
        stopping = false;
        if (p.turn?.status === 'failed') return fail({ error: p.turn.error });
        // What a stopped turn had said is not the answer.
        if (p.turn?.status === 'interrupted') result.output = '';
        // Taken by the turn but never read, as when it was stopped: the next one gets them.
        queue.unshift(...unread.splice(0));
        settle();
      }
    },
    /** Gives the working agent a note; false when the conversation is over. */
    send(text: string, stop: boolean): boolean {
      if (!pipe) return false;
      queue.push({ text, stop });
      give();
      return true;
    },
  };
}

const ITEMS: Record<string, (it: any) => object> = {
  agentMessage: (it) => ({ type: 'agent_message', text: it.text }),
  reasoning: (it) => ({ type: 'reasoning', text: [...(it.summary ?? []), ...(it.content ?? [])].join('\n\n') }),
  commandExecution: (it) => ({ type: 'command_execution', command: it.command, aggregated_output: it.aggregatedOutput ?? '', exit_code: it.exitCode, status: it.status }),
  fileChange: (it) => ({ type: 'file_change', changes: it.changes, status: it.status }),
  webSearch: (it) => ({ type: 'web_search', query: it.query }),
  mcpToolCall: (it) => ({ type: 'mcp_tool_call', server: it.server, tool: it.tool, status: it.status }),
};

/** The app server's notifications, as the events `codex exec --json` lines give. */
export function codexServerEvents(): Translate {
  const exec = codexEvents();
  const as = (m: object) => exec(JSON.stringify(m));
  let tokens: any = null;
  let thread = '';
  return (line) => {
    let m: any;
    try {
      m = JSON.parse(line);
    } catch {
      return [];
    }
    const p = m.params ?? {};
    // The run's own thread is the first one a reply names; a sub-agent's work is not shown as the run's.
    thread ||= String(m.result?.thread?.id ?? '');
    if (p.threadId && thread && p.threadId !== thread) return [];
    if (m.method === 'thread/tokenUsage/updated') tokens = p.tokenUsage?.total;
    if (m.method === 'error') return p.willRetry ? [] : as({ type: 'error', message: p.error?.message });
    if (m.method === 'turn/plan/updated') return as({ type: 'item.updated', item: { id: 'plan', type: 'todo_list', items: (p.plan ?? []).map((s: any) => ({ text: s.step, completed: s.status === 'completed' })) } });
    if (m.method === 'turn/completed') {
      if (p.turn?.status === 'failed') return as({ type: 'turn.failed', error: p.turn.error });
      // A stopped turn is not the run's result.
      return p.turn?.status === 'completed' ? as({ type: 'turn.completed', usage: { input_tokens: tokens?.inputTokens, output_tokens: tokens?.outputTokens } }) : [];
    }
    const item = ITEMS[p.item?.type];
    if (!item || (m.method !== 'item/started' && m.method !== 'item/completed')) return [];
    return as({ type: m.method.replace('/', '.'), item: { id: p.item.id, ...item(p.item) } });
  };
}
