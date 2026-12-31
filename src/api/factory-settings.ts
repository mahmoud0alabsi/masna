// The factory's own settings, for its Settings page: who it is on GitHub, which credentials
// it reads (names and whether they are set, never values), who approves plans, the global
// kill switch, and its projects. Changes here are individual-deployment only.

import { MODEL_STEPS, stepRuns } from '../workflow/workflow.ts';
import { AGENT_NAME } from '../agents/kinds.ts';
import { isKeyName } from '../setup/env-file-edit.ts';
import { configFile, POLICY_PATH } from '../names.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectWorkspace, runsOnFreeModelsOnly, saveConfig, stepSetup, workflowOf, validateProject, type GitHubAppConfig, type ProjectConfig } from '../config.ts';
import { AppTokens, readPem } from '../hosts/github-app.ts';
import type { FetchFn } from '../hosts/github.ts';
import { APP_ID_ENV, APP_KEY_ENV, appConfigured, appTokens, factoryAppEnv } from '../hosts/identity.ts';
import type { FactoryService } from '../service.ts';
import { appApiUrl } from './app-routes.ts';
import type { CredentialRow, FactoryView } from './types.ts';

type Env = Record<string, string | undefined>;

/** Where the running App came from: masna.yml (removable here) or the shell. */
export function appSource(service: FactoryService, env: Env = process.env): 'config' | 'environment' | null {
  if (!appConfigured(env)) return null;
  const a = service.cfg.githubApp;
  if (a && env[APP_ID_ENV] === String(a.appId) && a.keyFile && env[APP_KEY_ENV] === path.resolve(service.cfg.home, a.keyFile)) return 'config';
  return 'environment';
}

export async function factoryView(service: FactoryService, o: { actor: string | null; pollSeconds: number; webhooks: boolean; password: boolean; env?: Env; fetchFn?: FetchFn }): Promise<FactoryView> {
  const env = o.env ?? process.env;
  const cfg = service.cfg;
  const source = appSource(service, env);
  const tokens = source ? appTokens(appApiUrl(service), env, o.fetchFn) : null;
  let app: FactoryView['github']['app'] = null;
  if (tokens && source) {
    app = { appId: env[APP_ID_ENV]!, slug: cfg.githubApp?.slug ?? null, name: null, owner: cfg.githubApp?.owner ?? null, settingsUrl: null, installUrl: null, source, error: null };
    try {
      const info = await tokens.info();
      Object.assign(app, { slug: info.slug, name: info.name, owner: info.owner, settingsUrl: tokens.settingsUrl(info), installUrl: await tokens.installUrl() });
      // A rename on GitHub changes the slug: keep masna.yml in step so its links stay right.
      const a = cfg.githubApp;
      if (source === 'config' && a && (a.slug !== info.slug || a.owner !== info.owner || Boolean(a.orgOwned) !== info.orgOwned) && !service.reloadConfig()) {
        cfg.githubApp = { ...a, slug: info.slug, owner: info.owner, ...(info.orgOwned ? { orgOwned: true } : { orgOwned: undefined }), htmlUrl: info.htmlUrl || a.htmlUrl };
        if (!cfg.githubApp.orgOwned) delete cfg.githubApp.orgOwned;
        saveConfig(cfg);
      }
    } catch (e) {
      app.error = (e as Error).message.slice(0, 200);
    }
  }
  const projects = await Promise.all(
    cfg.projects.map(async (p) => {
      const t = source ? appTokens(p.apiUrl, env, o.fetchFn) : null;
      if (!t) return { id: p.id, repo: p.repo, installed: null, error: null };
      try {
        await t.token(p.repo);
        return { id: p.id, repo: p.repo, installed: true, error: null };
      } catch (e) {
        const m = (e as Error).message;
        return { id: p.id, repo: p.repo, installed: /not installed/.test(m) ? false : null, error: /not installed/.test(m) ? null : m.slice(0, 200) };
      }
    }),
  );

  let kill: FactoryView['kill'] = null;
  const st = service.enforce?.state;
  if (st) {
    const k = await st.killed('*');
    kill = { on: k.on && k.scope !== 'project', ...(k.scope ? { scope: k.scope } : {}), ...(k.by ? { by: k.by } : {}), ...(k.at ? { at: k.at } : {}) };
  }

  return {
    deployment: cfg.deployment,
    home: cfg.home,
    configFile: configFile(cfg.home),
    actor: o.actor,
    github: { app, projects },
    credentials: credentialRows(cfg.projects, Boolean(source), env),
    kill,
    serve: { pollSeconds: o.pollSeconds, webhooks: o.webhooks, password: o.password },
    projects: cfg.projects.map((p) => ({ id: p.id, repo: p.repo, mode: p.mode, pipeline: Boolean(p.pipeline) })),
  };
}

/** Every credential the factory reads, by env var name; the values never leave the process. */
export function credentialRows(projects: ProjectConfig[], app: boolean, env: Env): CredentialRow[] {
  const rows = new Map<string, CredentialRow & { parts: { text: string; needed: boolean }[] }>();
  const add = (name: string | undefined, purpose: string, project: string | null, needed = true) => {
    if (!name) return;
    const r = rows.get(name) ?? { name, purpose, set: Boolean(env[name]), projects: [], needed: false, parts: [] };
    rows.set(name, r);
    if (!r.parts.some((x) => x.text === purpose)) r.parts.push({ text: purpose, needed });
    else if (needed) r.parts.find((x) => x.text === purpose)!.needed = true;
    if (project && !r.projects.includes(project)) r.projects.push(project);
    r.needed ||= needed;
  };
  const ghNote = app ? ' (not used: Masna’s GitHub App is)' : '';
  for (const p of projects) {
    add(p.tokenEnv, `read GitHub${ghNote}`, p.id, !app);
    if (p.writeTokenEnv) add(p.writeTokenEnv, `comment on PRs${ghNote}`, p.id, !app && p.mode === 'advisory');
    if (p.pushTokenEnv) add(p.pushTokenEnv, `push branches and open PRs${ghNote}`, p.id, !app && Boolean(p.pipeline));
    if (p.enforce?.identity === 'token') add(p.enforce.tokenEnv, 'merge in enforce mode (enforce.identity: token)', p.id, p.mode === 'enforce');
    if (p.pipeline) {
      const { settings } = workflowOf(p);
      const steps = MODEL_STEPS.filter((step) => step !== 'challenge' && stepRuns(settings, step));
      const builders = new Set(steps.filter((step) => step !== 'review' && step !== 'specialists').map((step) => stepSetup(p, settings, step).kind));
      for (const step of steps) {
        const who = stepSetup(p, settings, step);
        const as = (step === 'review' || step === 'specialists') && !builders.has(who.kind) ? 'reviewer' : 'agent';
        add(who.credentialEnv, `the ${AGENT_NAME[who.kind]} ${as}`, p.id, !runsOnFreeModelsOnly(projects, who.credentialEnv));
      }
    }
    if (p.linear) add(p.linear.apiKeyEnv, 'Linear', p.id);
    if (p.board) add(p.board.tokenEnv, 'GitHub board', p.id);
  }
  // Linear can be switched on only once its key is saved, so there is a place to save it first.
  const offerLinear = !rows.has('LINEAR_API_KEY') && !projects.some((p) => p.linear && env[p.linear.apiKeyEnv]);
  if (offerLinear) add('LINEAR_API_KEY', 'Linear, to take tasks from it', null, false);
  const teams = [...new Set(projects.flatMap((p) => (p.linear ? [p.linear.team] : [])))];
  const how = new Map<string, string>([
    ['CLAUDE_CODE_OAUTH_TOKEN', 'Press Sign in to Claude on the dashboard, or run `masna agent login` in a terminal: both save the token themselves. Or run `claude setup-token` and paste the token it prints.'],
    ['OPENAI_API_KEY', 'Create a project key at platform.openai.com/api-keys; the agent needs only model access.'],
    ['OPENCODE_API_KEY', 'Create a key in the OpenCode console (opencode.ai/auth). The same key covers the Go subscription and pay-per-token Zen models.'],
  ]);
  const linearHowTo = `In Linear open Settings → Security & access → Personal API keys → New key. Permissions: Read and Write only (leave Admin, Create issues and Create comments off; Write already covers creating). Team access: only ${teams.join(', ') || 'the teams you will use'}. Masna reads issues, comments and their history, files tasks, moves issues between states, edits its own comments, adds the label it uses if missing, and links PRs.`;
  if (offerLinear) how.set('LINEAR_API_KEY', linearHowTo);
  for (const p of projects) {
    if (p.board)
      how.set(
        p.board.tokenEnv,
        'On GitHub open Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token. Tick only the project scope: fine-grained tokens and GitHub Apps cannot reach a personal account\'s board.',
      );
    if (p.linear) how.set(p.linear.apiKeyEnv, linearHowTo);
  }
  add('MASNA_ANTHROPIC_API_KEY', 'the optional LLM risk classifier (or ANTHROPIC_API_KEY)', null, false);
  // A name used for several things says only what it is still needed for.
  return [...rows.values()].map(({ parts, ...r }) => ({
    ...r,
    purpose: parts.filter((x) => x.needed || !r.needed).map((x) => x.text).join('; '),
    ...(how.has(r.name) ? { howTo: how.get(r.name) } : {}),
    ...(isKeyName(r.name) ? { canSave: true } : {}),
    ...(offerLinear && r.name === 'LINEAR_API_KEY' ? { offer: true } : {}),
  }));
}

/** Changes the factory's settings can take from the dashboard. Each returns an error in words, or null. */
export class FactorySettings {
  private readonly service: FactoryService;
  private readonly env: Env;
  private readonly fetchFn?: FetchFn;

  constructor(service: FactoryService, o: { env?: Env; fetchFn?: FetchFn } = {}) {
    this.service = service;
    this.env = o.env ?? process.env;
    this.fetchFn = o.fetchFn;
  }

  /**
   * Uses an App that already exists (made by you before, or by your organisation): its id and the
   * path of its key file on this machine. The key is checked against the App before anything is saved.
   */
  async useExistingApp(appIdRaw: unknown, keyFileRaw: unknown): Promise<{ error: string } | { app: GitHubAppConfig }> {
    if (appSource(this.service, this.env) === 'environment') return { error: 'MASNA_APP_ID and MASNA_APP_PRIVATE_KEY are set in the environment Masna started with. Change them there.' };
    const appId = Number(typeof appIdRaw === 'string' ? appIdRaw.trim() : appIdRaw);
    if (!Number.isInteger(appId) || appId <= 0) return { error: 'The App ID is the number on the App’s settings page on GitHub.' };
    if (typeof keyFileRaw !== 'string' || !keyFileRaw.trim()) return { error: 'Give the path of the App’s private key file (.pem) on this machine.' };
    if (keyFileRaw.includes('-----BEGIN')) return { error: 'Give the path of the key file, not the key itself: the key never goes into a web form or masna.yml.' };
    const home = this.service.cfg.home;
    // Windows' "Copy as path" puts quotes around it.
    const given = keyFileRaw.trim().replace(/^"(.*)"$/, '$1').replace(/^~(?=[\\/])/, () => process.env.HOME ?? os.homedir());
    const abs = path.resolve(home, given);
    let pem: string;
    try {
      if (!fs.statSync(abs).isFile()) return { error: `${abs} is not a file.` };
      pem = readPem(abs);
    } catch {
      return { error: `Could not read ${abs}.` };
    }
    if (!/-----BEGIN (RSA )?PRIVATE KEY-----/.test(pem)) return { error: `${abs} is not a private key (.pem) file.` };
    let info;
    const tokens = new AppTokens({ apiUrl: appApiUrl(this.service), appId: String(appId), pem, fetch: this.fetchFn });
    try {
      info = await tokens.info();
    } catch (e) {
      return { error: `GitHub did not accept this key for App ${appId}: ${(e as Error).message.slice(0, 160)}` };
    }
    // Keep the key private, wherever it lives.
    try {
      if ((fs.statSync(abs).mode & 0o077) !== 0) fs.chmodSync(abs, 0o600);
    } catch {
      // not ours to change; it still works
    }
    const inHome = !path.relative(home, abs).startsWith('..') && !path.isAbsolute(path.relative(home, abs));
    const app: GitHubAppConfig = { appId, slug: info.slug, keyFile: inHome ? path.relative(home, abs) : abs, ...(info.owner ? { owner: info.owner } : {}), ...(info.orgOwned ? { orgOwned: true } : {}), ...(info.htmlUrl ? { htmlUrl: info.htmlUrl } : {}) };
    this.connect(app);
    return { app };
  }

  /** Makes the running factory, and its config file, use this App. */
  connect(app: GitHubAppConfig): void {
    const unread = this.service.reloadConfig();
    if (unread) throw new Error(unread);
    const cfg = this.service.cfg;
    cfg.githubApp = app;
    saveConfig(cfg);
    delete this.env[APP_ID_ENV];
    delete this.env[APP_KEY_ENV];
    Object.assign(this.env, factoryAppEnv(cfg, this.env));
  }

  /** Stops using the App (the factory goes back to each project's tokens). The App and its key file stay. */
  disconnect(): { error: string } | { ok: true } {
    const unread = this.service.reloadConfig();
    if (unread) return { error: unread };
    const src = appSource(this.service, this.env);
    if (src === 'environment') return { error: 'The App comes from MASNA_APP_ID and MASNA_APP_PRIVATE_KEY in Masna’s environment. Unset them there and restart.' };
    if (!this.service.cfg.githubApp) return { error: 'Masna has no GitHub App.' };
    delete this.service.cfg.githubApp;
    saveConfig(this.service.cfg);
    delete this.env[APP_ID_ENV];
    delete this.env[APP_KEY_ENV];
    return { ok: true };
  }

  /** Adds a project in observe mode: it reads the repo's PRs and judges them, writing nothing to GitHub. */
  addProject(idRaw: unknown, repoRaw: unknown): { error: string } | { project: ProjectConfig } {
    const id = typeof idRaw === 'string' ? idRaw.trim() : '';
    const repo = typeof repoRaw === 'string' ? repoRaw.trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/+$/, '') : '';
    const unread = this.service.reloadConfig();
    if (unread) return { error: unread };
    const cfg = this.service.cfg;
    if (cfg.projects.some((p) => p.id === id)) return { error: `There is already a project called ${id}.` };
    const p: ProjectConfig = { id, host: 'github', repo, apiUrl: 'https://api.github.com', tokenEnv: 'GITHUB_TOKEN', advisoryChannel: 'comment', policyPath: POLICY_PATH, mode: 'observe' };
    try {
      validateProject(p);
    } catch (e) {
      return { error: (e as Error).message.replace(/^project [^:]*: /, '') };
    }
    cfg.projects.push(p);
    saveConfig(cfg);
    projectWorkspace(cfg, id);
    return { project: p };
  }
}
