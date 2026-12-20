// The terminal side of `masna setup`: questions, hidden input, running masna sub-commands, and
// reading a repo's root files from GitHub (through Masna's App when it has one).

import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { GitHubHost } from '../hosts/github.ts';
import { appTokens } from '../hosts/identity.ts';
import { readSecret } from './env-file-edit.ts';
import type { ReadRoot } from './repo-detect.ts';
import type { WizardIO } from './wizard.ts';

// cli.ts next to the sources, cli.js in the npm package's compiled dist/.
const SELF = fileURLToPath(import.meta.url);
const CLI_FILE = path.join(path.dirname(SELF), '..', `cli${path.extname(SELF)}`);

async function question(q: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(q);
  } finally {
    rl.close();
  }
}

export function terminalIO(interactive: boolean): WizardIO {
  return {
    interactive,
    say: (text) => console.log(text),
    ask: async (q, fallback) => (interactive ? (await question(q)).trim() || fallback : fallback),
    confirm: async (q, fallback) => {
      if (!interactive) return fallback;
      const a = (await question(`${q} [${fallback ? 'Y/n' : 'y/N'}] `)).trim().toLowerCase();
      return a ? a.startsWith('y') : fallback;
    },
    secret: (prompt) => (interactive ? readSecret(prompt) : Promise.resolve('')),
    run: (args, o) =>
      new Promise((resolve) => {
        if (!o?.quiet) console.log(`\n$ masna ${args.join(' ')}`);
        const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', CLI_FILE, ...args], { stdio: 'inherit' });
        child.on('close', (code) => resolve(code ?? 1));
        child.on('error', () => resolve(1));
      }),
  };
}

/** Reads files at the root of the repo's default branch; public repos work without the App. */
export function rootReader(repo: string, apiUrl: string): ReadRoot {
  const tokens = appTokens(apiUrl);
  const host = new GitHubHost({ apiUrl, repo, token: async () => (tokens ? tokens.token(repo).catch(() => undefined) : undefined) });
  let branch: Promise<string> | null = null;
  return async (file) => {
    branch ??= host.getDefaultBranch();
    return host.readFile(await branch, file);
  };
}
