// The browser half of the example: while it is on (this tab only), every /api/ request and the live
// stream are answered from the recording. Nothing is sent to this computer's Masna, so no button
// here can touch a real task or repository.

import { actionFor, answerFor, shiftTimes, type Did, type Recording } from './example.ts';

const ON_KEY = 'masna.example';
const DID_KEY = 'masna.example.did';
export const STEP_KEY = 'masna.example.step';
const RECORDING = '/example/answers.json';

export function inExample(): boolean {
  try {
    return typeof window !== 'undefined' && sessionStorage.getItem(ON_KEY) === '1';
  } catch {
    return false;
  }
}

/** Whether this build has the recording: a dashboard built without it offers no tour. */
export const hasExample = (): Promise<boolean> =>
  fetch(RECORDING, { method: 'HEAD' }).then((r) => r.ok && (r.headers.get('content-type') ?? '').includes('json'), () => false);

/** Both reload the page, so nothing read from one side is still in memory on the other. */
export function enterExample(): void {
  sessionStorage.setItem(ON_KEY, '1');
  sessionStorage.removeItem(DID_KEY);
  sessionStorage.removeItem(STEP_KEY);
  location.assign('/p/budget-app/inbox');
}

export function leaveExample(to: string): void {
  for (const key of [ON_KEY, DID_KEY, STEP_KEY]) sessionStorage.removeItem(key);
  location.assign(to);
}

const json = (status: number, body: string) => new Response(body, { status, headers: { 'content-type': 'application/json' } });

let installed = false;

export function installExample(): void {
  if (installed || !inExample()) return;
  installed = true;
  const realFetch = window.fetch.bind(window);
  const listeners = new Set<() => void>();
  let recording: Promise<Recording> | null = null;
  const read = () => (recording ??= realFetch(RECORDING).then((r) => r.json() as Promise<Recording>));
  const did = (): Did => JSON.parse(sessionStorage.getItem(DID_KEY) ?? '[0,0,0]') as Did;

  const api = async (path: string, method: string): Promise<Response> => {
    if (method === 'HEAD' || method === 'GET') {
      const r = await read();
      const body = answerFor(r, path, did());
      return body === null ? json(404, '{"error":"not found"}') : json(200, shiftTimes(body, Date.now() - r.now));
    }
    const action = actionFor(path);
    if (!action) return json(409, JSON.stringify({ ok: false, status: 409, error: 'This is an example, so that button does nothing here. It works on your own project.' }));
    const next = did();
    next[action[0]] = action[1];
    sessionStorage.setItem(DID_KEY, JSON.stringify(next));
    setTimeout(() => listeners.forEach((tell) => tell()), 600);
    return json(200, JSON.stringify({ ok: true, status: 200 }));
  };

  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return realFetch(input, init);
    return api(url.pathname.slice(5) + url.search, init?.method ?? (input instanceof Request ? input.method : 'GET'));
  };

  // The live stream only says that something changed, after the visitor did something.
  window.EventSource = class {
    readyState = 1;
    addEventListener(type: string, run: (e: unknown) => void) {
      if (type === 'open') setTimeout(() => run({}));
      if (type === 'change') listeners.add(() => run({ data: '{"type":"task","project":null}' }));
    }
    close() {}
  } as unknown as typeof EventSource;

  // The example's pull requests are not on GitHub.
  window.addEventListener(
    'click',
    (e) => {
      const link = (e.target as Element).closest?.('a[href^="https://github.com/you/"]');
      if (link) e.preventDefault();
    },
    true,
  );
}
