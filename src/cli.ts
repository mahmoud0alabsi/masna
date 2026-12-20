#!/usr/bin/env node
// masna: command-line entry point for Masna, the software factory.

import { formatChecks } from './setup/checks.ts';
import { CLI } from './setup/cli-name.ts';
import { runSetupChecks } from './setup/probe.ts';
import { buildStep, silentProgress, terminalProgress } from './progress.ts';
import { envNames, readSecret, setEnvVar, unsetEnvVar, validName } from './setup/env-file-edit.ts';
import { guessRepo, suggestPolicy } from './setup/repo-detect.ts';
import { terminalIO, rootReader } from './setup/terminal.ts';
import { runWizard } from './setup/wizard.ts';
import { formatReverts } from './revert/render.ts';
import { RevertStore } from './revert/store.ts';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { classifierFromEnv } from './classifiers/llm.ts';
import {
  checkDeployment,
  getProject,
  loadConfig,
  projectWorkspace,
  saveConfig,
  validateProject,
  yourLogin,
  type AdvisoryChannel,
  type Deployment,
  type GateMode,
  type ProjectConfig,
} from './config.ts';
import { openDb } from './db.ts';
import { gateSpend, loadPolicy, runGate, type GateDecision } from './gate.ts';
import { SpendStore } from './cost/spend.ts';
import { formatCost, parseCostCommand } from './cli-cost.ts';
import { GitHubHost } from './hosts/github.ts';
import { LocalGitHost } from './hosts/local.ts';
import { Ledger } from './ledger.ts';
import { buildReport, syncOutcomes } from './outcomes.ts';
import { parsePolicy } from './policy.ts';
import { createServer } from './server.ts';
import { FactoryService } from './service.ts';
import { realExec, Sandbox } from './agents/runner.ts';
import { agentDockerfile, agentImageTag, describeSource, DEFAULT_STACK, STACK_NAMES, STACKS, type ImageSource } from './agents/stacks.ts';
import { applyEnforceFlags, enforceDoctor, enforceSummary, parseEnforceCommand, parseKillCommand, recentChecks, runEnforce, type EnforceProbe } from './cli-enforce.ts';
import { EnforceState, graduationReport } from './enforce/state.ts';
import { enforceClientFor } from './hosts/github-enforce.ts';
import { applyPipelineFlags, applyWorkflowFlags, localActor, parseTaskCommand, stateLabel } from './cli-tasks.ts';
import { agentSettings, enforceSettings, pricesOf, workflowOf } from './config.ts';
import { TaskStore } from './tasks/store.ts';
import { workflowLockReason } from './workflow/workflow.ts';
import { appConfigured, appTokens, factoryAppEnv, githubAccess } from './hosts/identity.ts';
import { runSetupFlow, suggestAppName } from './hosts/app-setup.ts';
import { envFilePath, loadEnvFile } from './env-file.ts';
import { configFile, POLICY_PATH } from './names.ts';
import { createTaskSystem } from './tasks/wiring.ts';
import { checkForUpdate, updateCheckWanted } from './update-check.ts';
import { inContainer, SETUP_PORT } from './container.ts';
import { VERSION } from './version.ts';
import { findToken, loginImage, runLogin, TOKEN_NAME } from './agents/login.ts';

const HELP = `masna — Masna (مصنع), the software factory on your own machine

  masna --version                     Which Masna this is

Setup:
  masna setup [--yes] [--repo owner/name] [--stack STACK] [--skip-github]
        Walks you from a fresh clone to a running factory, asking only what it needs. Safe to run
        again. --yes (or no terminal) asks nothing and prints what is left to do.
  masna env set <NAME>                Store a secret in $MASNA_HOME/.env: typed with echo off, or piped in
  masna env unset <NAME> | env list   Remove one / list the names set there (never the values)
  masna init [--deployment individual|team]
        individual: one person's machine. SQLite in $MASNA_HOME, dashboard on localhost, polling.
        team:       shared service. Needs MASNA_DATABASE_URL (Postgres), a dashboard password
                    and a webhook secret.
  masna project add <id> --repo owner/name [--token-env VAR] [--api-url URL]
                           [--policy-path .masna/policy.yml] [--local-policy FILE]
                           [--mode observe|advisory|enforce] [--write-token-env VAR] [--advisory-channel comment|check_run]
  masna project set <id> [same flags as add, except --repo]
  masna project list
  Pipeline flags for project set (phase 2):
        --pipeline on|off --push-token-env VAR
        [--linear-team KEY --linear-key-env VAR [--linear-label masna]]
        [--agent claude-code|codex] [--reviewer claude-code|codex]
        [--agent-credential-env VAR] [--reviewer-credential-env VAR] [--agent-timeout MIN]
        [--stack node|python|go|java|rust|dotnet|ruby|php]   toolchain the agents and tests run with (default node)
        [--base-image IMAGE:TAG]   or your own pinned Debian/Ubuntu image; the factory adds its layer on top
  Workflow flags for project set (a preset plus your changes; refused while tasks are on their way to a PR):
        [--workflow standard|careful|fast|review-only] [--workflow-reset]
        [--plan-approval always|skip-low-risk] [--review off|single|debate] [--challenger claude-code|codex|none]
        [--fix-rounds 0-5] [--block-at P3|P4|P5] [--screenshots on|off] [--local-ci on|off] [--fix-pr-comments on|off] [--ci-fix-rounds 0-5] [--fix-own-pr-ci on|off]
        [--build-tasks on|off] [--review-own-prs on|off] [--max-review-lines N|none]
        [--model STEP=MODEL ...]   model per agent step: default, plan, build, review, challenge, fix, pr_comments,
                                   ci_fix or conflict, e.g. --model plan=claude-opus-5-5 (STEP=preset clears it)
        any setting can be given as "preset" to go back to the preset's value
  Enforce flags for project set (phase 3; needs the identity's env vars set):
        [--enforce-style gate|reviews] [--identity app|token] [--app-id-env VAR --app-key-env VAR]
        [--enforce-token-env VAR] [--merge-method squash|merge|rebase] [--ci-check NAME ...]
  masna github-app create [--org ORG] [--app-name NAME] [--api-url URL]
                                        Give the factory its own GitHub identity: creates a GitHub App in
                                        your browser, keeps its key in the Masna home. Every read, comment,
                                        push, PR and merge then shows as the App's bot, for every project.
  masna github-app status             Which App the factory uses, and whether it is installed on each project's repo
  masna agent stacks                  List the predefined stacks and which projects use each
  masna agent build-image             Build the images the coding agents run in, one per stack in use
  masna agent login                   Sign the agents in to Claude from their image and save the token (no Claude Code needed here)
  masna doctor                        Check everything from scratch: Node, Docker, credentials, the GitHub App,
                                        projects, the pipeline and enforce. --json gives each check an id and its fix
  masna enforce <project>             Show each tier: graduated?, auto or person, drop-backs, kill switch
  masna enforce <project> --auto low|medium [--force]   Let a graduated tier auto-merge (--force: before graduating; recorded)
  masna enforce <project> --human low|medium            Send a tier back to needing a person
  masna kill on|off [<project>]       Stop (or resume) all auto-merging; no project = every project
  masna policy check <file>            Validate a policy file
  masna policy suggest <project>       Print a starter .masna/policy.yml, with install and test commands guessed from the repo

Run:
  masna serve [--port 4600] [--host 127.0.0.1] [--poll 60]
        Dashboard + webhook endpoint (/webhook/github) + job worker + poller.
  masna gate <project> <pr> [<pr>...]  Evaluate PRs now and record decisions
  masna scan <project> [--state open|merged] [--limit N]
  masna sync <project>                 Record what actually happened to judged PRs
  masna report [<project>]             Calibration report and graduation check
  masna cost [<project>] [--month YYYY-MM]  Model spend this month (or that month), per project, kind and task
  masna reverts [<project>]            Merges watched after landing: clean, re-run, reverted or reported
  masna ledger verify                  Check the event log hash chain

Tasks (phase 2: a person approves each plan before code is written):
  masna task new <project> <title> [--body TEXT]
  masna task list [project]
  masna task show|approve|retry|cancel <id>
  masna task revise <id> <notes>
  masna check <repo-dir> <branch> [<branch>...] [--base main]
        Judge local branches before opening a PR (not recorded; CI assumed green)

Common flags:  --json   machine-readable output

Environment:
  MASNA_HOME                 Masna's folder (default ~/.masna, or ./.masna if there is one): masna.yml, ledger.db, workspaces/
  MASNA_IN_CONTAINER         Set to 1 by the Docker image (listens on 0.0.0.0 inside it; doctor checks the home path)
  MASNA_DEPLOYMENT           Overrides deployment in masna.yml (individual|team)
  MASNA_DATABASE_URL         postgres://… shared team database (otherwise SQLite at MASNA_DB)
  MASNA_DB                   SQLite file (default $MASNA_HOME/ledger.db)
  MASNA_DASHBOARD_PASSWORD   Dashboard login (required for team, or when not on localhost)
  MASNA_WEBHOOK_SECRET       GitHub webhook secret (required for team; webhooks off without it)
  MASNA_PUBLIC_URL           Public dashboard URL, used for links in PR comments and secure cookies
  <token_env>                Read-only token per project (GitHub App installation token or CI secret)
  <write_token_env>          Advisory-mode token per project (may comment / create check runs)
  MASNA_USER                 Email you approve plans as (default: git config user.email)
  MASNA_NO_UPDATE_CHECK      1: never check npm for a newer Masna (serve and doctor check once a day)
  MASNA_ANTHROPIC_API_KEY    Team API key for the optional AI classifier (MASNA_LLM_MODEL to override)
`;

function die(msg: string): never {
  console.error(`error: ${msg}`);
  process.exit(1);
}

function hostFor(p: ProjectConfig): GitHubHost {
  const access = githubAccess(p);
  if (access.via === 'tokens' && !process.env[p.tokenEnv]) console.error(`warning: ${p.tokenEnv} is not set; using unauthenticated GitHub API (public repos, low rate limit)`);
  return new GitHubHost({ apiUrl: p.apiUrl, repo: p.repo, token: () => access.token('read') });
}

async function openLedger(home: string): Promise<Ledger> {
  return Ledger.open(await openDb(home));
}

function printDecision(d: GateDecision, recorded: boolean): void {
  const icon = { would_auto_merge: '✅', needs_human: '👤', blocked: '⛔', pending: '⏳', not_ready: '·' }[d.verdict];
  console.log(`${icon} ${d.project} #${d.prNumber} ${d.facts.title}`);
  console.log(`   verdict: ${d.verdict}   tier: ${d.finalTier}${d.llm ? ` (rules: ${d.deterministicTier}, llm: ${d.llm.tier})` : ''}   sha: ${d.headSha.slice(0, 8)}   policy: ${d.policyHash}${recorded ? '' : '   (already recorded)'}`);
  for (const r of d.reasons) console.log(`   - ${r}`);
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      repo: { type: 'string' },
      'token-env': { type: 'string' },
      'write-token-env': { type: 'string' },
      'advisory-channel': { type: 'string' },
      'api-url': { type: 'string' },
      'policy-path': { type: 'string' },
      'local-policy': { type: 'string' },
      mode: { type: 'string' },
      deployment: { type: 'string' },
      state: { type: 'string', default: 'open' },
      limit: { type: 'string', default: '50' },
      base: { type: 'string', default: 'main' },
      port: { type: 'string' },
      host: { type: 'string' },
      poll: { type: 'string' },
      json: { type: 'boolean', default: false },
      body: { type: 'string', default: '' },
      pipeline: { type: 'string' },
      'push-token-env': { type: 'string' },
      'allow-unprotected-branch': { type: 'string' },
      'linear-team': { type: 'string' },
      'linear-key-env': { type: 'string' },
      'linear-label': { type: 'string' },
      'linear-project': { type: 'string' },
      agent: { type: 'string' },
      reviewer: { type: 'string' },
      'agent-credential-env': { type: 'string' },
      'reviewer-credential-env': { type: 'string' },
      'agent-timeout': { type: 'string' },
      stack: { type: 'string' },
      'base-image': { type: 'string' },
      workflow: { type: 'string' },
      'workflow-reset': { type: 'boolean', default: false },
      'build-tasks': { type: 'string' },
      'plan-approval': { type: 'string' },
      review: { type: 'string' },
      challenger: { type: 'string' },
      'fix-rounds': { type: 'string' },
      'ci-fix-rounds': { type: 'string' },
      'local-ci': { type: 'string' },
      'fix-own-pr-ci': { type: 'string' },
      'block-at': { type: 'string' },
      screenshots: { type: 'string' },
      'fix-pr-comments': { type: 'string' },
      'review-own-prs': { type: 'string' },
      'max-review-lines': { type: 'string' },
      model: { type: 'string', multiple: true },
      'enforce-style': { type: 'string' },
      identity: { type: 'string' },
      'app-id-env': { type: 'string' },
      'app-key-env': { type: 'string' },
      'enforce-token-env': { type: 'string' },
      'merge-method': { type: 'string' },
      'ci-check': { type: 'string', multiple: true },
      auto: { type: 'string' },
      human: { type: 'string' },
      force: { type: 'boolean', default: false },
      month: { type: 'string' },
      org: { type: 'string' },
      'app-name': { type: 'string' },
      yes: { type: 'boolean', short: 'y', default: false },
      'skip-github': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
      version: { type: 'boolean', short: 'v', default: false },
    },
  });
  const [cmd, sub, ...rest] = positionals;
  if (values.version || cmd === 'version') {
    console.log(`masna ${VERSION}${inContainer() ? ' (Docker image)' : ''}`);
    return;
  }
  if (!cmd || values.help) {
    console.log(HELP);
    return;
  }
  const cfg = loadConfig();
  // Secrets kept in the factory's own .env file (exported variables win).
  const envFile = loadEnvFile(cfg.home);
  if (envFile.warning) console.error(`note: ${envFile.warning}`);
  // The App that github-app create saved: its id and key file become the env defaults every GitHub client reads.
  Object.assign(process.env, factoryAppEnv(cfg, process.env));

  switch (cmd) {
    case 'init': {
      const dep = (values.deployment ?? 'individual') as Deployment;
      if (dep !== 'individual' && dep !== 'team') die('--deployment must be individual or team');
      cfg.deployment = dep;
      saveConfig(cfg);
      console.log(`Masna home ${cfg.home} set to ${dep} deployment.`);
      if (dep === 'team') {
        console.log('Before `masna serve`, set MASNA_DATABASE_URL (Postgres), MASNA_DASHBOARD_PASSWORD and MASNA_WEBHOOK_SECRET.');
      } else {
        console.log('Next: masna project add <id> --repo owner/name, then masna serve (dashboard on http://127.0.0.1:4600).');
      }
      return;
    }

    case 'project': {
      if (sub === 'add' || sub === 'set') {
        const id = rest[0] ?? die(`project ${sub} needs an <id>`);
        const existing = cfg.projects.find((p) => p.id === id);
        if (sub === 'add' && existing) die(`project "${id}" already exists (use project set)`);
        if (sub === 'set' && !existing) die(`unknown project "${id}"`);
        const base: ProjectConfig = existing ?? {
          id,
          host: 'github',
          repo: values.repo ?? die('--repo owner/name is required'),
          apiUrl: 'https://api.github.com',
          tokenEnv: 'GITHUB_TOKEN',
          advisoryChannel: 'comment',
          policyPath: POLICY_PATH,
          mode: 'observe',
        };
        const p: ProjectConfig = {
          ...base,
          apiUrl: values['api-url'] ?? base.apiUrl,
          tokenEnv: values['token-env'] ?? base.tokenEnv,
          writeTokenEnv: values['write-token-env'] ?? base.writeTokenEnv,
          advisoryChannel: (values['advisory-channel'] as AdvisoryChannel) ?? base.advisoryChannel,
          policyPath: values['policy-path'] ?? base.policyPath,
          localPolicy: values['local-policy'] ? path.resolve(values['local-policy']) : base.localPolicy,
        };
        Object.assign(p, applyPipelineFlags(p, values));
        Object.assign(p, applyEnforceFlags(p, values, process.env));
        const withWorkflow = applyWorkflowFlags(p, values);
        if (withWorkflow.workflow) p.workflow = withWorkflow.workflow;
        else delete p.workflow;
        validateProject(p);
        if (existing && workflowOf(existing).hash !== workflowOf(p).hash) {
          // Tasks on their way to a PR hold the workflow in place.
          const ledger = await openLedger(cfg.home);
          try {
            const locked = workflowLockReason(await new TaskStore(ledger).inFlight(id));
            if (locked) die(`workflow not changed: ${locked}`);
          } finally {
            await ledger.close();
          }
        }
        cfg.projects = existing ? cfg.projects.map((x) => (x.id === id ? p : x)) : [...cfg.projects, p];
        saveConfig(cfg);
        projectWorkspace(cfg, id);
        console.log(`${sub === 'add' ? 'added' : 'updated'} project ${id} (${p.repo}, ${p.mode} mode). Config: ${configFile(cfg.home)}`);
        if (p.pipeline) console.log('pipeline on: run masna agent build-image, then masna doctor.');
        if (p.mode === 'advisory' && cfg.deployment === 'individual') {
          console.log('note: in individual deployments, advisory mode posts from your machine. If teammates also run it, they will update the same PR comment.');
        }
      } else if (sub === 'list') {
        if (values.json) return console.log(JSON.stringify(cfg.projects, null, 2));
        console.log(`deployment: ${cfg.deployment}`);
        if (!cfg.projects.length) console.log('no projects yet: masna project add <id> --repo owner/name');
        for (const p of cfg.projects) {
          console.log(`${p.id}\t${p.repo}\t${p.mode}${p.mode === 'advisory' ? `(${p.advisoryChannel})` : ''}\tread:${p.tokenEnv}${p.writeTokenEnv ? `\twrite:${p.writeTokenEnv}` : ''}\tpolicy:${p.localPolicy ?? p.policyPath}${p.pipeline ? `\tpipeline:on(push:${p.pushTokenEnv}${p.linear ? `, linear:${p.linear.team}` : ''})` : ''}`);
        }
      } else die('usage: masna project add|set|list');
      return;
    }

    case 'policy': {
      if (sub === 'suggest') {
        const p = getProject(cfg, rest[0] ?? die('usage: masna policy suggest <project>'));
        const guess = await guessRepo(rootReader(p.repo, p.apiUrl)).catch((e: Error) => {
          console.error(`note: could not read ${p.repo} (${e.message.split('\n')[0].slice(0, 160)}), so the commands are left for you to fill in.`);
          return null;
        });
        process.stdout.write(suggestPolicy(guess));
        return;
      }
      if (sub !== 'check' || !rest[0]) die('usage: masna policy check <file> | masna policy suggest <project>');
      const pol = parsePolicy(fs.readFileSync(rest[0], 'utf8'));
      console.log(`ok: ${pol.rules.length} rules, ${pol.tripwires.length} tripwires (+ built-ins), default tier ${pol.defaultTier}, auto_merge low=${pol.autoMerge.low} medium=${pol.autoMerge.medium}, llm ${pol.llm.enabled ? 'on' : 'off'}`);
      return;
    }

    case 'setup': {
      const interactive = Boolean(process.stdin.isTTY) && !values.yes;
      const progress = terminalProgress();
      const fresh = () => {
        const c = loadConfig();
        Object.assign(process.env, factoryAppEnv(c, process.env));
        return c;
      };
      const r = await runWizard(terminalIO(interactive), {
        config: fresh,
        initHome: () => {
          const c = fresh();
          c.deployment = 'individual';
          saveConfig(c);
        },
        checks: async (full) => runSetupChecks(fresh(), { full, progress }),
        setSecret: (name, value) => {
          setEnvVar(cfg.home, name, value);
          process.env[name] = value;
        },
        guess: (repo) => progress.track(`Reading ${repo} on GitHub to guess its stack`, () => guessRepo(rootReader(repo, 'https://api.github.com'))),
      }, { repo: values.repo, stack: values.stack, skipGithub: values['skip-github'] });
      if (!r.ok) process.exitCode = 1;
      return;
    }

    case 'env': {
      if (sub === 'list') {
        const names = envNames(cfg.home);
        if (values.json) return console.log(JSON.stringify(names));
        console.log(names.length ? names.join('\n') : `nothing in ${envFilePath(cfg.home)} yet`);
        return;
      }
      const name = rest[0];
      if ((sub !== 'set' && sub !== 'unset') || !name) die('usage: masna env set <NAME> | masna env unset <NAME> | masna env list');
      if (!validName(name)) die(`"${name}" is not a valid variable name`);
      if (sub === 'unset') {
        console.log(unsetEnvVar(cfg.home, name) ? `removed ${name} from ${envFilePath(cfg.home)}` : `${name} was not in ${envFilePath(cfg.home)}`);
        return;
      }
      const value = await readSecret(`${name} (hidden): `);
      if (!value) die('nothing typed: .env is unchanged');
      const file = setEnvVar(cfg.home, name, value);
      console.log(`saved ${name} in ${file} (only you can read it). Restart masna serve if it is running.`);
      return;
    }

    case 'serve': {
      const settings = {
        host: values.host ?? (cfg.deployment === 'team' || inContainer() ? '0.0.0.0' : '127.0.0.1'),
        port: Number(values.port ?? process.env.PORT ?? 4600),
        pollSeconds: Number(values.poll ?? (cfg.deployment === 'team' ? 300 : 60)),
        dashboardPassword: process.env.MASNA_DASHBOARD_PASSWORD || undefined,
        webhookSecret: process.env.MASNA_WEBHOOK_SECRET || undefined,
        inContainer: inContainer(),
      };
      const db = await openDb(cfg.home);
      const problems = checkDeployment(cfg, settings, db.kind);
      if (problems.length) {
        await db.close();
        die(`cannot start ${cfg.deployment} deployment:\n  - ${problems.join('\n  - ')}`);
      }
      const ledger = await Ledger.open(db);
      await new SpendStore(ledger.db).backfill(); // agent runs from before cost tracking
      const publicUrl = process.env.MASNA_PUBLIC_URL?.replace(/\/+$/, '');
      const service = new FactoryService(cfg, ledger, { dashboardUrl: publicUrl });
      if (appConfigured()) console.log(`  github: the factory's GitHub App${cfg.githubApp?.slug ? ` (${cfg.githubApp.slug}[bot])` : ''} for every project`);
      else {
        for (const p of cfg.projects) {
          if (!process.env[p.tokenEnv]) console.error(`warning: ${p.id}: ${p.tokenEnv} is not set (unauthenticated, public repos only). Run masna github-app create to give the factory its own GitHub identity.`);
          if (p.mode === 'advisory' && !process.env[p.writeTokenEnv!]) console.error(`warning: ${p.id}: advisory mode but ${p.writeTokenEnv} is not set; nothing will be posted`);
        }
      }
      const actor = cfg.deployment === 'individual' ? localActor() : undefined;
      const server = createServer({ ...settings, service, dbKind: db.kind, secureCookies: publicUrl?.startsWith('https://'), actor });
      server.listen(settings.port, settings.host, () => {
        const shown = settings.host === '0.0.0.0' ? 'localhost' : settings.host;
        console.log(`Masna ${VERSION} (${cfg.deployment}, ${db.kind}) on http://${shown}:${settings.port}`);
        console.log(`  projects: ${cfg.projects.map((p) => `${p.id}[${p.mode}]`).join(', ') || '(none)'}`);
        console.log(`  webhooks: ${settings.webhookSecret ? `POST /webhook/github` : 'off (no MASNA_WEBHOOK_SECRET)'}   polling: ${settings.pollSeconds ? `every ${settings.pollSeconds}s` : 'off'}`);
        console.log(`  dashboard login: ${settings.dashboardPassword ? 'password' : 'none (localhost only)'}`);
        if (service.tasks) console.log(`  task pipeline: on for ${cfg.projects.filter((p) => p.pipeline).map((p) => p.id).join(', ')}; approving as ${actor ?? '(nobody: set MASNA_USER)'}`);
        if (updateCheckWanted({ tty: Boolean(process.stdout.isTTY) })) void checkForUpdate(cfg.home).then((m) => m && console.log(`  ${m}`));
      });
      service.start({ pollSeconds: settings.pollSeconds });
      const shutdown = () => {
        service.stop();
        server.close(() => void ledger.close().then(() => process.exit(0)));
        setTimeout(() => process.exit(0), 5000).unref();
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
      return;
    }

    case 'gate':
    case 'scan': {
      const project = getProject(cfg, sub ?? die(`usage: masna ${cmd} <project> ...`));
      const host = hostFor(project);
      const progress = values.json ? silentProgress : terminalProgress();
      const loaded = await progress.track(`Reading the policy of ${project.repo}`, () => loadPolicy(project, host));
      const classifier = loaded.policy.llm.enabled ? classifierFromEnv(loaded.policy.llm.model) : null;
      if (loaded.policy.llm.enabled && !classifier) {
        console.error('warning: policy enables the LLM classifier but no API key is set; running rules only');
      }
      let numbers: number[];
      if (cmd === 'gate') {
        numbers = rest.map(Number);
        if (!numbers.length || numbers.some((n) => !Number.isInteger(n) || n <= 0)) die('gate needs PR numbers');
      } else {
        const state = values.state === 'merged' ? 'merged' : 'open';
        numbers = (await progress.track(`Listing ${state} PRs in ${project.repo}`, () => host.listPullRequests(state, Number(values.limit)))).map((p) => p.number);
        console.error(`scanning ${numbers.length} ${state} PRs in ${project.repo} with policy ${loaded.hash} (${loaded.source})`);
      }
      const ledger = await openLedger(cfg.home);
      const out: GateDecision[] = [];
      try {
        for (const [i, n] of numbers.entries()) {
          try {
            progress.step(`Judging PR #${n}${numbers.length > 1 ? ` (${i + 1} of ${numbers.length})` : ''}`);
            const d = await runGate({ project, host, prNumber: n, loaded, classifier });
            progress.done();
            const spent = gateSpend(d);
            if (spent) await new SpendStore(ledger.db).tryRecord(spent, pricesOf(cfg));
            const recorded = await ledger.recordDecision(d);
            out.push(d);
            if (!values.json) printDecision(d, recorded);
          } catch (e) {
            progress.done();
            console.error(`#${n}: ${(e as Error).message}`);
          }
        }
      } finally {
        progress.done();
        await ledger.close();
      }
      if (values.json) console.log(JSON.stringify(out.map(({ facts, ...d }) => ({ ...d, title: facts.title })), null, 2));
      return;
    }

    case 'check': {
      const dir = path.resolve(sub ?? die('usage: masna check <repo-dir> <branch> [...]'));
      if (!rest.length) die('check needs at least one branch');
      const local: ProjectConfig = {
        id: 'local',
        host: 'github',
        repo: 'local/check',
        apiUrl: 'https://api.github.com',
        tokenEnv: 'GITHUB_TOKEN',
        advisoryChannel: 'comment',
        policyPath: values['policy-path'] ?? POLICY_PATH,
        localPolicy: values['local-policy'] ? path.resolve(values['local-policy']) : undefined,
        mode: 'observe',
      };
      const out: GateDecision[] = [];
      const progress = values.json ? silentProgress : terminalProgress();
      for (const branch of rest) {
        const host = new LocalGitHost({ dir, base: values.base!, head: branch });
        const d = await progress.track(`Checking ${branch}`, async () => {
          const loaded = await loadPolicy(local, host);
          const classifier = loaded.policy.llm.enabled ? classifierFromEnv(loaded.policy.llm.model) : null;
          return runGate({ project: local, host, prNumber: 0, loaded, classifier });
        });
        d.facts.title = `${branch}: ${d.facts.title}`;
        out.push(d);
        if (!values.json) printDecision(d, true);
      }
      if (values.json) console.log(JSON.stringify(out.map(({ facts, ...d }) => ({ ...d, title: facts.title, files: facts.files })), null, 2));
      else console.log(`\n(local check: CI assumed green; ${classifierFromEnv() ? 'LLM classifier on where policy enables it' : 'no API key, rules only'})`);
      return;
    }

    case 'sync': {
      const project = getProject(cfg, sub ?? die('usage: masna sync <project>'));
      const ledger = await openLedger(cfg.home);
      try {
        const { updated } = await terminalProgress().track(`Reading merged and closed PRs in ${project.repo}`, () => syncOutcomes(project.id, hostFor(project), ledger));
        console.log(`synced outcomes for ${updated} PRs in ${project.id}`);
      } finally {
        await ledger.close();
      }
      return;
    }

    case 'report': {
      const ledger = await openLedger(cfg.home);
      try {
        const ids = sub ? [getProject(cfg, sub).id] : cfg.projects.map((p) => p.id);
        const reports = [];
        for (const id of ids) reports.push(buildReport(id, await ledger.latestDecisions(id), await ledger.outcomes(id)));
        if (values.json) return console.log(JSON.stringify(reports, null, 2));
        for (const r of reports) {
          console.log(`\n== ${r.project}: ${r.decisions} PRs judged`);
          console.log(`   verdicts: ${Object.entries(r.byVerdict).map(([k, v]) => `${k}=${v}`).join('  ') || '(none)'}`);
          for (const t of r.tiers) {
            console.log(
              `   ${t.tier.padEnd(6)} would-auto-merge ${t.wouldAutoMerge}, settled ${t.settled}, objections ${t.objections}, reverts ${t.reverts} → ${t.graduates ? 'GRADUATES' : 'not yet'}: ${t.why}`,
            );
          }
          console.log(`   sent to humans and merged: ${r.mergedNeedsHuman}; of those merged with no requested changes: ${r.missedAutomation} (candidates to automate)`);
        }
      } finally {
        await ledger.close();
      }
      return;
    }

    case 'ledger': {
      if (sub !== 'verify') die('usage: masna ledger verify');
      const ledger = await openLedger(cfg.home);
      try {
        const v = await ledger.verify();
        if (v.ok) console.log(`ledger intact: ${v.events} events`);
        else die(`ledger hash chain broken at event ${v.brokenAt} (of ${v.events})`);
      } finally {
        await ledger.close();
      }
      return;
    }

    case 'task': {
      let c;
      try {
        c = parseTaskCommand(sub, rest, values.body);
      } catch (e) {
        die((e as Error).message);
      }
      const ledger = await openLedger(cfg.home);
      try {
        const sys = createTaskSystem(cfg, ledger, { hostFor, log: (m) => console.error(m) });
        const who = localActor() ?? 'cli';
        if (c.kind === 'new') {
          const p = getProject(cfg, c.project);
          if (!p.pipeline) die(`the pipeline is off for ${p.id}: masna project set ${p.id} --pipeline on --push-token-env NAME`);
          const wf = workflowOf(p);
          if (!wf.settings.buildTasks) die(`${p.id} runs the ${wf.preset} workflow, which does not build tasks`);
          const t = await sys.store.create({ project: p.id, source: 'dashboard', title: c.title, body: c.body, workflow: wf });
          await ledger.enqueue(p.id, t.id, 'task', 'cli: new task');
          console.log(`task #${t.id} created. A running masna serve plans it next; follow it with: masna task show ${t.id}`);
        } else if (c.kind === 'list') {
          const list = await sys.store.list(c.project);
          if (values.json) return console.log(JSON.stringify(list, null, 2));
          if (!list.length) console.log('no tasks yet: masna task new <project> <title>');
          for (const t of list) console.log(`#${t.id}\t${t.project}\t${stateLabel(t.state)}\t${t.linearKey ?? ''}\t${t.title}`);
        } else {
          const t = (await sys.store.get(c.id)) ?? die(`no task #${c.id}`);
          if (c.kind === 'show') {
            if (values.json) return console.log(JSON.stringify({ task: t, runs: await sys.store.runs(t.id) }, null, 2));
            console.log(`#${t.id} ${t.title}\n${stateLabel(t.state)}${t.stuckReason ? `: ${t.stuckReason}` : ''}  (${t.project}${t.linearUrl ? `, ${t.linearUrl}` : ''}${t.prUrl ? `, ${t.prUrl}` : ''})`);
            if (t.plan) console.log(`\n--- plan${t.approvedBy ? ` (approved by ${t.approvedBy})` : ''} ---\n${t.plan}`);
            if (t.findings.length) console.log(`\n--- findings ---\n${t.findings.map((f) => `[${f.priority ? `P${f.priority} ` : ''}${f.severity}] ${f.file ?? ''}${f.lines ? `:${f.lines[0]}-${f.lines[1]}` : ''} ${f.message.split('\n')[0]}`).join('\n')}`);
          } else if (c.kind === 'approve' || c.kind === 'revise') {
            if (cfg.deployment === 'team') die('in a team deployment, approve on the Linear issue');
            const actor = localActor() ?? die('set MASNA_USER to your email (or git user.email) to approve');
            const r = c.kind === 'approve' ? await sys.pipeline.approve(t.id, { email: actor }) : await sys.pipeline.revise(t.id, (c as { notes: string }).notes, { email: actor });
            if (!r.ok) die(`${actor} cannot do that: ${r.reason}`);
            console.log(c.kind === 'approve' ? `#${t.id} approved by ${actor}; a running masna serve builds it next.` : `#${t.id} sent back for a new plan.`);
          } else if (c.kind === 'retry') {
            const r = await sys.pipeline.retry(t.id, who);
            console.log(r ? `#${t.id} resumes at: ${stateLabel(r.state)}.` : `#${t.id} is not stuck (${stateLabel(t.state)}).`);
          } else {
            const r = await sys.pipeline.cancel(t.id, who);
            console.log(r ? `#${t.id} cancelled.` : `#${t.id} is already ${stateLabel(t.state)}.`);
          }
        }
      } finally {
        await ledger.close();
      }
      return;
    }

    case 'agent': {
      const piped = cfg.projects.filter((p) => p.pipeline);
      if (sub === 'stacks') {
        for (const name of STACK_NAMES) {
          const users = piped.filter((p) => !p.agent?.image && !p.agent?.baseImage && (p.agent?.stack ?? DEFAULT_STACK) === name).map((p) => p.id);
          console.log(`${name.padEnd(7)} ${STACKS[name].tools}  [${STACKS[name].base}]${users.length ? `  used by: ${users.join(', ')}` : ''}`);
        }
        for (const p of piped.filter((x) => x.agent?.baseImage)) console.log(`custom  ${p.id}: ${p.agent!.baseImage}`);
        for (const p of piped.filter((x) => x.agent?.image)) console.log(`by hand ${p.id}: ${p.agent!.image} (not built or checked by the factory)`);
        return;
      }
      if (sub === 'login') {
        if (!process.stdin.isTTY) die(`masna agent login needs a terminal: it shows a sign-in link and waits for the code. (In Docker: docker exec -it masna masna agent login.)`);
        const image = loginImage(cfg);
        if (!(await new Sandbox(realExec, image).imagePresent())) die(`The agents' image ${image} is not built yet: run masna agent build-image first.`);
        console.log(`Signing Claude in from ${image}. Open the link it shows, sign in, and paste the code back here.\n`);
        const r = await runLogin(image);
        let token = findToken(r.output);
        if (!token && r.code === 0) token = (await readSecret(`\nCould not read the token above. Paste it (hidden; Enter to skip): `)) || null;
        if (!token) die(r.code === 0 ? `Nothing saved. Later: masna agent login, or masna env set ${TOKEN_NAME}.` : `claude setup-token stopped (exit ${r.code}); nothing was saved.`);
        setEnvVar(cfg.home, TOKEN_NAME, token);
        console.log(`\nSaved ${TOKEN_NAME} (…${token.slice(-4)}) in ${envFilePath(cfg.home)}. Restart masna serve if it is running.`);
        return;
      }
      if (sub !== 'build-image') die('usage: masna agent stacks | masna agent build-image | masna agent login');
      // One image per distinct stack or base image; hand-set images are the owner's to build.
      const wanted = new Map<string, { tag: string; src: ImageSource; projects: string[] }>();
      const sources: ImageSource[] = piped.length ? [] : [{ stack: DEFAULT_STACK }];
      for (const p of piped) {
        if (p.agent?.image) {
          console.log(`skipping ${p.id}: agent.image ${p.agent.image} is set by hand.`);
          continue;
        }
        const a = agentSettings(p);
        const src: ImageSource = a.baseImage ? { baseImage: a.baseImage } : { stack: a.stack };
        const w = wanted.get(a.image) ?? { tag: a.image, src, projects: [] };
        w.projects.push(p.id);
        wanted.set(a.image, w);
      }
      for (const src of sources) wanted.set(agentImageTag(src), { tag: agentImageTag(src), src, projects: [] });
      for (const w of wanted.values()) {
        console.log(`building ${w.tag}: ${describeSource(w.src)}${w.projects.length ? ` for ${w.projects.join(', ')}` : ''} (a few minutes the first time)…`);
        const progress = terminalProgress();
        let last = '';
        progress.step(`Building ${w.tag}`);
        const r = await realExec('docker', ['build', '-t', w.tag, '-'], {
          input: agentDockerfile(w.src),
          timeoutMs: 30 * 60_000,
          onOutput: (chunk) => {
            const s = buildStep(chunk);
            if (s && s !== last) progress.step(`Building ${w.tag}: ${(last = s)}`);
          },
        }).finally(() => progress.done());
        if (r.code !== 0) die(`docker build failed for ${w.tag}:\n${(r.stderr || r.stdout).slice(-2000)}`);
      }
      console.log(`built ${[...wanted.keys()].join(', ') || 'nothing'}.`);
      return;
    }

    case 'doctor': {
      const progress = values.json ? silentProgress : terminalProgress();
      const rep = await runSetupChecks(cfg, { checkServe: true, progress });
      for (const p of cfg.projects.filter((x) => x.mode === 'enforce' || x.enforce)) {
        const e = enforceDoctor(p, process.env, await progress.track(`Checking enforce on ${p.repo}`, () => probeEnforce(p)));
        for (const l of e.ok) rep.checks.push({ id: 'enforce', project: p.id, status: 'ok', line: `enforce: ${l}` });
        for (const l of e.warn) rep.checks.push({ id: 'enforce', project: p.id, status: 'warn', line: `enforce: ${l}` });
        for (const l of e.fix) rep.checks.push({ id: 'enforce', project: p.id, status: 'fix', line: `enforce: ${l}`, fix: { who: 'you' } });
      }
      rep.ok = !rep.checks.some((c) => c.status === 'fix');
      rep.ready &&= rep.ok;
      if (values.json) console.log(JSON.stringify(rep, null, 2));
      else {
        console.log(formatChecks(rep.checks));
        console.log(rep.ready ? '\nReady: open the dashboard and start a task.' : rep.ok ? '\nNothing is broken; finish the warnings above to start tasks.' : `\n${rep.checks.filter((c) => c.status === 'fix').length} to fix. ${CLI} setup walks you through them.`);
        if (updateCheckWanted({ tty: Boolean(process.stdout.isTTY) })) {
          const update = await progress.track('Checking for a newer Masna', () => checkForUpdate(cfg.home));
          if (update) console.log(`\n${update}`);
        }
      }
      if (!rep.ok) process.exitCode = 1;
      return;
    }

    case 'github-app': {
      if (sub === 'create') {
        if (appConfigured() && cfg.githubApp === undefined) die('MASNA_APP_ID and MASNA_APP_PRIVATE_KEY are already set in this shell: unset them first, or keep using that App.');
        if (cfg.githubApp) console.log(`note: this replaces the App ${cfg.githubApp.slug ?? cfg.githubApp.appId} in ${path.basename(configFile(cfg.home))} (its key file stays where it is).`);
        const apiUrl = values['api-url'] ?? 'https://api.github.com';
        const name = values['app-name'] ?? (await suggestAppName({ apiUrl, owner: values.org ?? yourLogin(cfg) }));
        // In the image the page must be reachable from the host's browser: a fixed port, published on 127.0.0.1.
        const where = inContainer() ? { port: SETUP_PORT, bindHost: '0.0.0.0' } : {};
        const flow = await runSetupFlow({ apiUrl, home: cfg.home, name, org: values.org, publicUrl: process.env.MASNA_PUBLIC_URL, ...where });
        if (inContainer()) console.log(`Open ${flow.url} in your browser (the container publishes port ${SETUP_PORT} on 127.0.0.1).`);
        else console.log(`Opening ${flow.url} in your browser. If nothing opens, open it yourself.`);
        console.log(`GitHub will ask you to confirm the App ${name}${values.org ? ` for ${values.org}` : ''}, then send you back here.`);
        if (!inContainer()) await realExec(process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open', [flow.url], { timeoutMs: 10_000 }).catch(() => undefined);
        try {
          const { app, installUrl } = await terminalProgress().track('Waiting for you to confirm the App on GitHub (Ctrl-C to stop)', flow.done);
          cfg.githubApp = app;
          saveConfig(cfg);
          console.log(`created ${app.slug} (App id ${app.appId}). Key: ${path.join(cfg.home, app.keyFile!)} (only you can read it).`);
          console.log(`Next: install it on your account and on any organisation, choosing the repos: ${installUrl}`);
          console.log('Then: masna github-app status');
        } catch (e) {
          die((e as Error).message);
        }
        return;
      }
      if (sub === 'status') {
        if (!appConfigured()) {
          console.log('No GitHub App: projects use their token env vars. Run masna github-app create to give the factory its own identity.');
          return;
        }
        const progress = terminalProgress();
        for (const p of cfg.projects) {
          const tokens = appTokens(p.apiUrl)!;
          try {
            await progress.track(`Checking ${p.repo}`, () => tokens.token(p.repo));
            console.log(`${p.id}\t${p.repo}\tinstalled: acts as ${await tokens.slug()}[bot]`);
          } catch (e) {
            console.log(`${p.id}\t${p.repo}\t${(e as Error).message}`);
          }
        }
        if (!cfg.projects.length) console.log(`App ${cfg.githubApp?.slug ?? process.env.MASNA_APP_ID} is set up; no projects yet.`);
        return;
      }
      die('usage: masna github-app create [--org ORG] [--app-name NAME] | masna github-app status');
    }

    case 'enforce': {
      const cmd = parseEnforceCommand([sub, ...rest].filter(Boolean) as string[], { auto: values.auto, human: values.human, force: values.force });
      const p = getProject(cfg, 'show' in cmd ? cmd.show : cmd.project);
      const ledger = await openLedger(cfg.home);
      try {
        const state = new EnforceState(ledger);
        const report = await graduationReport(ledger, state, p.id);
        if ('show' in cmd) {
          for (const l of enforceSummary(p, report, await state.tiersOn(p.id), await state.killed(p.id), await state.dropBacks(p.id))) console.log(l);
          return;
        }
        const policy = (await terminalProgress().track(`Reading the policy of ${p.repo}`, () => loadPolicy(p, hostFor(p)))).policy;
        console.log(await runEnforce(cmd, { state, report, policy, actor: localActor() ?? 'cli' }));
        if (cmd.on && p.mode !== 'enforce') console.log(`note: ${p.id} is in ${p.mode} mode; nothing merges until: masna project set ${p.id} --mode enforce`);
      } finally {
        await ledger.close();
      }
      return;
    }

    case 'kill': {
      const k = parseKillCommand(sub, rest);
      if (k.project !== '*') getProject(cfg, k.project);
      const ledger = await openLedger(cfg.home);
      try {
        await new EnforceState(ledger).setKill(k.project, k.on, localActor() ?? 'cli');
      } finally {
        await ledger.close();
      }
      const scope = k.project === '*' ? 'every project' : k.project;
      console.log(k.on ? `kill switch ON for ${scope}: nothing auto-merges; every PR needs a person. A running factory takes back queued auto-merges within about 30 seconds.` : `kill switch off for ${scope}.`);
      return;
    }

    case 'reverts': {
      if (sub) getProject(cfg, sub);
      const ledger = await openLedger(cfg.home);
      try {
        console.log(formatReverts(await new RevertStore(ledger.db).recent(sub, 50)));
      } finally {
        await ledger.close();
      }
      return;
    }

    case 'cost': {
      let c: ReturnType<typeof parseCostCommand>;
      try {
        c = parseCostCommand([sub, ...rest, ...(values.month !== undefined ? ['--month', values.month] : [])].filter((x): x is string => x !== undefined));
      } catch (e) {
        return die((e as Error).message);
      }
      if (c.project) getProject(cfg, c.project);
      const ledger = await openLedger(cfg.home);
      try {
        const spend = new SpendStore(ledger.db);
        await spend.backfill();
        console.log(formatCost(await spend.summary(c.month, c.project)));
      } finally {
        await ledger.close();
      }
      return;
    }

    default:
      die(`unknown command "${cmd}". Run masna --help`);
  }
}

/** Reads what `masna doctor` needs to judge a project's enforce setup. */
async function probeEnforce(p: ProjectConfig): Promise<EnforceProbe> {
  const probe: EnforceProbe = { rules: new Error('not read'), login: new Error('not signed in'), appId: null, seenChecks: [], groupChecks: null };
  let client;
  try {
    client = enforceClientFor(p);
  } catch (e) {
    return { ...probe, login: e as Error, rules: e as Error };
  }
  const host = hostFor(p);
  try {
    probe.login = await client.login();
    probe.appId = await client.appId();
    probe.actionsWrite = await client.actionsWrite().catch(() => null);
  } catch (e) {
    probe.login = e as Error;
  }
  try {
    const branch = await host.getDefaultBranch();
    probe.rules = await client.branchRules(branch);
    const names = async (sha: string) => [...(await client.checkRuns(sha)).map((c) => c.name), ...(await client.statuses(sha)).map((x) => x.context)];
    probe.seenChecks = await recentChecks(host, names, enforceSettings(p).ciChecks);
    if (probe.rules.mergeQueue) {
      const groups = (await client.queueEntries(branch)).filter((e) => e.groupSha);
      if (groups.length) probe.groupChecks = await names(groups[0].groupSha!);
    }
  } catch (e) {
    if (probe.rules instanceof Error) probe.rules = e as Error;
  }
  return probe;
}

main().catch((e) => die((e as Error).message));
