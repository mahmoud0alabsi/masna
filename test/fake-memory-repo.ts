// A repo on a made-up GitHub, enough of it for the memory pull request.
import type { MemoryPrClient } from '../src/memory.ts';
import { MEMORY_BRANCH, MEMORY_FILE } from '../src/names.ts';

export function memoryRepo(initial?: string) {
  const branches = new Map<string, string | undefined>([['main', initial]]);
  const prs: { number: number; state: 'open' | 'merged' | 'closed'; url: string }[] = [];
  const writes: string[] = [];
  const open = () => prs.find((p) => p.state === 'open');
  const client = {
    defaultBranch: async () => 'main',
    rootNames: async () => [],
    fileAt: async (ref: string, path: string) => {
      const text = path === MEMORY_FILE ? branches.get(ref) : undefined;
      return text === undefined ? null : { text, blob: `blob:${text}` };
    },
    prFor: async () => open() ?? prs.at(-1) ?? null,
    branchTip: async () => 'main',
    createBranch: async (branch: string) => {
      if (branches.has(branch)) return { created: false, exists: true, message: 'exists' };
      branches.set(branch, branches.get('main'));
      return { created: true, exists: false, message: '' };
    },
    resetBranch: async (branch: string) => void branches.set(branch, branches.get('main')),
    deleteBranch: async (branch: string) => (branches.delete(branch), { deleted: true, gone: false, message: '' }),
    putFile: async (o: { branch: string; text: string }) => {
      writes.push(o.text);
      branches.set(o.branch, o.text);
    },
    openPullRequest: async () => {
      const pr = { number: 90 + prs.length, state: 'open' as const, url: `https://github.com/acme/web/pull/${90 + prs.length}` };
      prs.push(pr);
      return pr;
    },
    closePullRequest: async (n: number) => void (prs.find((p) => p.number === n)!.state = 'closed'),
  } satisfies MemoryPrClient;
  return {
    client,
    prs,
    writes,
    get main() { return branches.get('main'); },
    set main(t: string | undefined) { branches.set('main', t); },
    get proposed() { return branches.get(MEMORY_BRANCH); },
    set proposed(t: string | undefined) { branches.set(MEMORY_BRANCH, t); },
    merge() {
      branches.set('main', branches.get(MEMORY_BRANCH));
      open()!.state = 'merged';
    },
    close() {
      open()!.state = 'closed';
    },
  };
}
