// `masna setup`: takes a solo developer from a fresh clone to a running factory.
//
// Safe to run again: each step looks at the setup checks first and skips what is done. Steps that
// need you (a token, the GitHub App in your browser) are explained; with --yes or without a
// terminal it asks nothing and prints what is left, so a script or a coding agent can run it.
// Secrets are only ever read with echo off and written to .masna/.env.

import { STACK_NAMES, isStack, type StackName } from '../agents/stacks.ts';
import type { FactoryConfig } from '../config.ts';
import { formatChecks, type SetupCheck, type SetupReport } from './checks.ts';
import { CLI } from './cli-name.ts';
import { inContainer } from '../container.ts';
import type { RepoGuess } from './repo-detect.ts';
import type { Colors } from '../ui.ts';

/** What a message is, so a richer terminal can mark it (plain output ignores it). */
export type SayKind = 'info' | 'success' | 'warn' | 'step';

export interface WizardIO {
  interactive: boolean;
  /** Colours for the checks list; plain when absent. */
  colors?: Colors;
  /** Columns to wrap the checks list to; 0 or absent: no wrapping. */
  width?: number;
  /** Opens and closes the session on a guided terminal; plain output says the text instead. */
  intro?(title: string): void;
  outro?(text: string): void;
  say(text: string, kind?: SayKind): void;
  ask(question: string, fallback: string): Promise<string>;
  confirm(question: string, fallback: boolean): Promise<boolean>;
  secret(prompt: string): Promise<string>;
  /** Pick one of a list; without it the question is asked as text. */
  choose?(question: string, options: { value: string; hint?: string }[], fallback: string): Promise<string>;
  /** Runs `masna <args>` with this terminal; resolves to its exit code. quiet: do not echo the command. */
  run(args: string[], o?: { quiet?: boolean }): Promise<number>;
}

export interface WizardDeps {
  /** The config as it is now (child commands change masna.yml). */
  config(): FactoryConfig;
  /** Creates masna.yml for a solo developer. */
  initHome(): void;
  checks(full: boolean): Promise<SetupReport>;
  setSecret(name: string, value: string): void;
  /** Reads the repo's root to guess its stack and commands; null when it cannot. */
  guess(repo: string): Promise<RepoGuess | null>;
}

export interface WizardOptions {
  repo?: string;
  stack?: string;
  skipGithub?: boolean;
}

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** A project id from a repo name: lowercase letters, digits and dashes. */
export function projectId(repo: string, taken: string[]): string {
  const base = repo.split('/')[1].toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'app';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

const failing = (r: SetupReport, id: string): SetupCheck[] => r.checks.filter((c) => c.id === id && c.status === 'fix');

export async function runWizard(io: WizardIO, deps: WizardDeps, opts: WizardOptions = {}): Promise<SetupReport> {
  if (io.intro) {
    io.intro('Masna setup');
    io.say('Safe to run again: it skips what is already done.');
  } else io.say(`Masna setup. Safe to run again: it skips what is already done.${io.interactive ? '' : ' (Not asking anything: no terminal, or --yes.)'}\n`);

  // 1. This machine.
  let r = await deps.checks(false);
  const node = failing(r, 'node')[0];
  if (node) {
    io.say(`${node.line}\nInstall it, then run ${CLI} setup again.`);
    return r;
  }
  for (const c of [...failing(r, 'git'), ...failing(r, 'docker')]) io.say(`Before tasks can run: ${c.line}`, 'warn');

  // 2. The factory home.
  if (failing(r, 'home').length) {
    deps.initHome();
    io.say(`Created ${deps.config().home}/masna.yml for one developer.`, 'success');
  }

  // 3. The agents' credential.
  for (const c of failing(r, 'agent-credential')) {
    const name = c.line.split(' ')[0];
    if (!io.interactive) {
      io.say(`To do: ${c.line}`, 'warn');
      continue;
    }
    io.say(name === 'CLAUDE_CODE_OAUTH_TOKEN'
      ? `The agents sign in to Claude with a long-lived token from your subscription. If Claude Code is on this computer, run claude setup-token in another terminal and paste the token here. Otherwise press Enter: Masna signs you in from the agents' image once it is built.`
      : `The agents need ${name}.`);
    const value = await io.secret(`Paste ${name} (hidden; Enter to skip): `);
    if (value) {
      deps.setSecret(name, value);
      io.say(`Saved ${name} in ${deps.config().home}/.env (only you can read it).`, 'success');
    } else io.say(`Skipped. Later: ${CLI} env set ${name}`, 'warn');
  }

  // 4. Masna's own GitHub App.
  r = await deps.checks(false);
  if (failing(r, 'github-app').length && !opts.skipGithub) {
    if (io.interactive && (await io.confirm('Create Masna\'s GitHub App now? It opens your browser; you confirm it on GitHub and pick the repos to install it on.', true))) {
      const code = await io.run(['github-app', 'create']);
      if (code !== 0) io.say(`The GitHub App was not created. Try again with ${CLI} github-app create, or from the dashboard (Settings, Connect GitHub).`, 'warn');
    } else io.say(`To do: create Masna's GitHub App with ${CLI} github-app create, or on the dashboard (Settings, Connect GitHub).`, 'warn');
  }

  // 5. A project with the task pipeline on.
  const cfg = deps.config();
  if (!cfg.projects.length) {
    const repo = (opts.repo ?? (io.interactive ? await io.ask('Which GitHub repo should Masna work on? owner/name (Enter to skip): ', '') : '')).trim();
    if (repo && !REPO.test(repo)) io.say(`"${repo}" is not owner/name; skipped. Later: ${CLI} project add <id> --repo owner/name`, 'warn');
    else if (repo) {
      const id = projectId(repo, []);
      const guess = await deps.guess(repo).catch(() => null);
      let stack: string = opts.stack ?? guess?.stack ?? 'node';
      if (!opts.stack && io.interactive) {
        stack = io.choose
          ? await io.choose(`Which stack do the agents and tests run in?${guess ? ` (guessed from ${guess.evidence.join(', ')})` : ''}`, STACK_NAMES.map((value) => ({ value, hint: value === stack && guess ? 'guessed' : undefined })), stack)
          : await io.ask(`Stack the agents and tests run in (${STACK_NAMES.join(', ')})${guess ? `, from ${guess.evidence.join(', ')}` : ''} [${stack}]: `, stack);
      }
      if (!isStack(stack)) {
        io.say(`"${stack}" is not a stack; using node. Change it with ${CLI} project set ${id} --stack <stack>.`);
        stack = 'node';
      }
      // Asked once here; it changes later on the project's Settings page, and each PR can override it.
      const deleteBranch = io.interactive && (await io.confirm('Delete a PR\'s branch after it merges? Each PR can still keep its own from its page.', false));
      if ((await io.run(['project', 'add', id, '--repo', repo])) === 0) await io.run(['project', 'set', id, '--pipeline', 'on', '--stack', stack as StackName, ...(deleteBranch ? ['--delete-branch', 'on'] : [])]);
    } else io.say(`To do: add a project on the dashboard (Settings, Add project) or with ${CLI} project add <id> --repo owner/name.`, 'warn');
  } else if (!cfg.projects.some((p) => p.pipeline)) {
    const p = cfg.projects[0];
    if (io.interactive && (await io.confirm(`Turn the task pipeline on for ${p.id} (${p.repo}), so Masna can build tasks there?`, true))) {
      await io.run(['project', 'set', p.id, '--pipeline', 'on', ...(p.agent?.stack || p.agent?.baseImage ? [] : ['--stack', opts.stack ?? 'node'])]);
    }
  }

  // 6. The agents' image.
  r = await deps.checks(true);
  if (failing(r, 'agent-image').some((c) => c.fix?.who === 'cli')) {
    if (!io.interactive || (await io.confirm('Build the agents\' Docker image now? It takes a few minutes the first time.', true))) await io.run(['agent', 'build-image']);
    r = await deps.checks(true);
  }

  // 7. Claude's sign-in from the agents' image, when no token was pasted above.
  const claude = r.checks.some((c) => c.id === 'agent-credential' && c.status === 'fix' && c.line.startsWith('CLAUDE_CODE_OAUTH_TOKEN '));
  if (claude && io.interactive && !failing(r, 'agent-image').length) {
    if (await io.confirm('Sign the agents in to Claude now? It shows a link to open in your browser.', true)) {
      await io.run(['agent', 'login']);
      r = await deps.checks(true);
    }
  }

  // 8. What is left.
  const left = r.checks.filter((c) => c.status !== 'ok');
  io.say(`\n${left.length ? `Still to do:\n${formatChecks(left, io.colors, io.width)}` : 'Everything checks out.'}`, left.length ? 'warn' : 'success');
  if (r.checks.some((c) => c.id === 'policy-test-command' && c.status === 'fix')) {
    const p = r.checks.find((c) => c.id === 'policy-test-command' && c.status === 'fix')!.project;
    io.say(`\nYour repo needs a .masna/policy.yml that says how to install and test it. A starter, guessed from the repo:\n    ${CLI} policy suggest ${p} > .masna/policy.yml   (run inside your repo, check it, then commit it)`);
  }
  const start = inContainer()
    ? 'Start Masna with docker compose up -d (or the docker run command in the README) then run docker exec masna masna open to sign in.'
    : `Start Masna with ${CLI} serve, then run ${CLI} open to sign in.`;
  const again = `${CLI} doctor shows this list again at any time.`;
  if (io.outro) {
    io.say(again);
    io.outro(start);
  } else io.say(`\n${start} ${again}`);
  return r;
}
