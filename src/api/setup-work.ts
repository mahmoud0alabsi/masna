// What the Get started card does in place of a terminal: building the agents' image, signing in to
// Claude, storing a key, saying who approves plans and opening the policy file's pull request. The work
// belongs to the engine, not to a browser tab: a reload shows it still going, and two tabs see the same one.
//
// Values only ever go in, over a POST body, into $MASNA_HOME/.env and this process's environment.

import { buildImage, wantedImages } from '../agents/build-image.ts';
import { ClaudeSignIn, type SignInDeps } from '../agents/claude-sign-in.ts';
import { AGENT_KINDS, DEFAULT_CREDENTIAL } from '../agents/kinds.ts';
import { loginImage, TOKEN_NAME } from '../agents/login.ts';
import { realExec, Sandbox, type Exec } from '../agents/runner.ts';
import { STACK_NAMES, STACKS } from '../agents/stacks.ts';
import { agentFor } from '../config.ts';
import type { FetchFn } from '../hosts/github.ts';
import { appConfigured } from '../hosts/identity.ts';
import type { FactoryService } from '../service.ts';
import { agentCredentials, challengerCredentials } from '../setup/checks.ts';
import { envNames, isKeyName, setEnvVar } from '../setup/env-file-edit.ts';
import { PolicyPr } from '../setup/policy-pr.ts';
import { RepoFiles } from '../setup/repo-files.ts';
import { credentialRows } from './factory-settings.ts';
import { forgetSetup } from './setup.ts';
import type { ImageBuildView, PolicyFileView, RepoFileId, RepoFileView, SetupWorkView } from './types.ts';
import { RULES_FILE } from '../names.ts';

type Env = Record<string, string | undefined>;
export type Refusal = { status: number; error: string };

export class SetupWork {
  /** Called when something here changed, so open tabs look again. */
  onChange: () => void = () => {};
  readonly signIn: ClaudeSignIn;
  private readonly policy: PolicyPr;
  private readonly files: RepoFiles;
  private readonly service: FactoryService;
  private readonly exec: Exec;
  private readonly env: Env;
  private build: ImageBuildView | null = null;
  private building: Promise<string | null> | null = null;
  private readonly stopping = new AbortController();

  constructor(service: FactoryService, o: { exec?: Exec; env?: Env; fetch?: FetchFn; signIn?: Partial<SignInDeps> } = {}) {
    this.service = service;
    this.exec = o.exec ?? realExec;
    this.env = o.env ?? process.env;
    this.policy = new PolicyPr({ env: this.env, fetch: o.fetch });
    this.files = new RepoFiles({ env: this.env, fetch: o.fetch });
    this.signIn = new ClaudeSignIn({
      exec: this.exec,
      image: () => loginImage(service.cfg),
      buildImage: () => this.startBuild(),
      save: async (token) => (await this.saveKey(TOKEN_NAME, token))?.error ?? null,
      onChange: () => this.onChange(),
      ...o.signIn,
    });
  }

  view(): SetupWorkView {
    return {
      build: this.build,
      signIn: this.signIn.view,
      stacks: STACK_NAMES.map((name) => ({ name, tools: STACKS[name].tools })),
      projects: this.service.cfg.projects.map((p) => ({ id: p.id, stack: p.agent?.stack ?? null, ownImage: Boolean(p.agent?.baseImage || p.agent?.image) })),
    };
  }

  /** Ends what runs (Masna is stopping). The sign-in's container is stopped with the agents'. */
  stop(): void {
    this.stopping.abort();
    this.signIn.cancel();
  }

  /**
   * Builds every image in use, or joins the build that runs: never two at once. Settles with an error
   * in words, or null; it never rejects.
   */
  startBuild(): Promise<string | null> {
    this.building ??= this.buildAll()
      .catch((e: Error) => this.buildFailed(e.message))
      .finally(() => {
        this.building = null;
        forgetSetup();
        this.onChange();
      });
    return this.building;
  }

  private buildFailed(error: string, log: string | null = null): string {
    if (this.build) this.build = { ...this.build, status: 'failed', step: null, endedAt: new Date().toISOString(), error, log };
    return error;
  }

  private async buildAll(): Promise<string | null> {
    this.build = { status: 'running', startedAt: new Date().toISOString(), endedAt: null, image: null, n: 0, of: 0, step: null, error: null, log: null };
    this.onChange();
    if (!(await new Sandbox(this.exec, 'unused').available())) return this.buildFailed('Docker is not running. Start Docker Desktop, then try again.');
    const { images } = wantedImages(this.service.cfg);
    if (!images.length) return this.buildFailed('Every project uses an image you build yourself, so there is nothing for Masna to build.');
    let told = 0;
    for (const [i, w] of images.entries()) {
      this.build = { ...this.build, image: w.tag, n: i + 1, of: images.length, step: null };
      this.onChange();
      const log = await buildImage(this.exec, w, {
        signal: this.stopping.signal,
        onStep: (step) => {
          this.build = { ...this.build!, step };
          // Cached steps fly past: tell the tabs at most twice a second (they also look by themselves).
          if (Date.now() - told < 500) return;
          told = Date.now();
          this.onChange();
        },
      });
      if (log) return this.buildFailed('Docker could not build the image. Check your internet connection and free disk space, then try again.', log);
    }
    this.build = { ...this.build, status: 'done', step: null, endedAt: new Date().toISOString() };
    return null;
  }

  /** A project's policy file, or the pull request that adds it, as GitHub has them now. */
  async policyFile(project: string): Promise<PolicyFileView | Refusal> {
    const p = this.service.project(project);
    if (!p) return { status: 404, error: 'No such project.' };
    const v = await this.policy.view(p);
    // Merged since the checks last ran: they must not say it is missing for another minute.
    if ('state' in v && v.state === 'ready') forgetSetup();
    return v;
  }

  /** Opens the pull request that adds the commands to the project's policy file, or finds the open one. */
  async openPolicyPr(project: unknown, install: unknown, test: unknown, by = 'dashboard'): Promise<Refusal | { pr: number | null }> {
    const p = typeof project === 'string' ? this.service.project(project) : undefined;
    if (!p) return { status: 404, error: 'No such project.' };
    const r = await this.policy.open(p, install, test);
    if ('error' in r) return r;
    if (r.opened) await this.service.ledger.recordEvent(p.id, 'config.policy_pr_opened', { pr: r.pr, path: p.policyPath, by });
    forgetSetup();
    this.onChange();
    return { pr: r.pr };
  }

  /** The policy or MASNA.md as the Rules page shows it. */
  async repoFile(project: string, file: RepoFileId): Promise<RepoFileView | Refusal> {
    const p = this.service.project(project);
    if (!p) return { status: 404, error: 'No such project.' };
    // Three or four GitHub reads: shown from the last answer while they are made again.
    const r = await this.service.kept.get(
      `file:${p.repo}:${file}:${p.policyPath}`,
      async () => {
        const view = await this.files.view(p, file);
        if ('status' in view || view.error) throw Object.assign(new Error(view.error ?? ''), { view });
        return view;
      },
      // A refusal is never kept: what caused it may just have been put right.
      { freshMs: 15_000, retryMs: 0, waitMs: 20_000, about: { project: p.id } },
    );
    if ('value' in r) return r.value;
    return (r.error as Error & { view?: RepoFileView | Refusal }).view ?? { status: 502, error: r.error.message };
  }

  /** Saves a changed file as a pull request. */
  async saveRepoFile(project: string, file: RepoFileId, text: unknown, blob: unknown, title: unknown, by = 'dashboard'): Promise<Refusal | { pr: number; url: string; opened: boolean }> {
    const p = this.service.project(project);
    if (!p) return { status: 404, error: 'No such project.' };
    const r = await this.files.save(p, file, text, blob, title);
    if ('error' in r) return r;
    await this.service.ledger.recordEvent(p.id, 'config.file_pr_saved', { pr: r.pr, path: file === 'policy' ? p.policyPath : RULES_FILE, opened: r.opened, by });
    await this.service.forgetRules(p);
    await this.service.kept.forget(`file:${p.repo}:${file}:${p.policyPath}`);
    this.onChange();
    return r;
  }

  /** The names a key can be stored for: every agent's, and the ones the setup checks and the credentials list ask for. */
  keyNames(): string[] {
    const cfg = this.service.cfg;
    const agents = AGENT_KINDS.flatMap((kind) => [DEFAULT_CREDENTIAL[kind], ...cfg.projects.flatMap((p) => ['build', 'review'].map((role) => agentFor(p, role, kind).credentialEnv))]);
    const listed = [...agents, ...agentCredentials(cfg), ...challengerCredentials(cfg).map((c) => c.name), ...credentialRows(cfg.projects, appConfigured(this.env), this.env).map((r) => r.name)];
    // LINEAR_API_KEY is taken before any project uses Linear: a project's settings ask for it first.
    return [...new Set([...listed, 'LINEAR_API_KEY'])].filter(isKeyName);
  }

  /** Why this name cannot be stored here, or null when it can. */
  nameRefusal(name: unknown): Refusal | null {
    if (typeof name !== 'string' || !this.keyNames().includes(name)) return { status: 400, error: 'Masna does not ask for a key with that name, so it was not saved.' };
    // A variable exported where Masna started wins over .env at the next start.
    if (this.env[name] && !envNames(this.service.cfg.home).includes(name)) return { status: 409, error: `${name} is set in the environment Masna was started with. Change it there.` };
    return null;
  }

  /** Stores one key. The answer names the variable at most, never the value. */
  async saveKey(name: unknown, value: unknown, by = 'dashboard'): Promise<Refusal | null> {
    const no = this.nameRefusal(name);
    if (no || typeof name !== 'string') return no;
    if (typeof value !== 'string' || !value.trim()) return { status: 400, error: 'Paste the key first: nothing was saved.' };
    const key = value.trim();
    // eslint-disable-next-line no-control-regex
    if (/[\x00-\x1f\x7f]/.test(value)) return { status: 400, error: 'A key is one line of text. Copy it again, without line breaks.' };
    if (key.length > 4096) return { status: 400, error: 'That is too long to be a key.' };
    if (name === TOKEN_NAME && !/^sk-ant-oat[A-Za-z0-9_-]{20,}$/.test(key)) return { status: 400, error: 'That is not a token from claude setup-token: those start with sk-ant-oat.' };
    const refused = this.store(name, key);
    if (refused) return refused;
    if (name === TOKEN_NAME && this.signIn.view?.status === 'failed') this.signIn.cancel();
    await this.service.ledger.recordEvent('*', 'config.key_saved', { name, by });
    this.onChange();
    return null;
  }

  /** Says who approves plans here, when neither MASNA_USER nor git knows. */
  async saveApprover(email: unknown): Promise<Refusal | { actor: string }> {
    const actor = typeof email === 'string' ? email.trim() : '';
    if (!/^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,}$/.test(actor)) return { status: 400, error: 'Write your email address, like you@example.com.' };
    const refused = this.store('MASNA_USER', actor);
    if (refused) return refused;
    await this.service.ledger.recordEvent('*', 'config.approver_set', { by: actor });
    this.onChange();
    return { actor };
  }

  /** Writes .env and this process's environment: agents, Linear and the board read it at each use. */
  private store(name: string, value: string): Refusal | null {
    try {
      setEnvVar(this.service.cfg.home, name, value);
    } catch {
      return { status: 500, error: `Could not write ${name} to the .env file in the Masna folder. Check that you can write there.` };
    }
    this.env[name] = value;
    forgetSetup();
    return null;
  }
}
