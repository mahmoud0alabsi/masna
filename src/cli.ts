#!/usr/bin/env node
// masna: command-line entry point for Masna, the software factory.

import { overlapsOf } from './tasks/overlap.ts';
import { checksSummary, formatChecks } from './setup/checks.ts';
import { CLI } from './setup/cli-name.ts';
import { runSetupChecks } from './setup/probe.ts';
import { silentProgress, terminalProgress } from './progress.ts';
import { envNames, readSecret, setEnvVar, unsetEnvVar, validName } from './setup/env-file-edit.ts';
import { guessRepo, suggestPolicy } from './setup/repo-detect.ts';
import { terminalIO, rootReader } from './setup/terminal.ts';
import { runWizard } from './setup/wizard.ts';
import { clackIO } from './setup/clack-io.ts';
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
  type ProjectConfig, baseBranchOf } from './config.ts';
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
import { planReader } from './limits-live.ts';
import { FactoryService } from './service.ts';
import { realExec, Sandbox } from './agents/runner.ts';
import { buildImage, wantedImages } from './agents/build-image.ts';
import { describeSource, DEFAULT_STACK, STACK_NAMES, STACKS } from './agents/stacks.ts';
import { applyEnforceFlags, enforceDoctor, enforceSummary, parseEnforceCommand, parseKillCommand, recentChecks, runEnforce, type EnforceProbe } from './cli-enforce.ts';
import { EnforceState, graduationReport } from './enforce/state.ts';
import { enforceClientFor } from './hosts/github-enforce.ts';
import { applyPipelineFlags, applyWorkflowFlags, localActor, parseTaskCommand, stateLabel } from './cli-tasks.ts';
import { withTestFirst, withPlanMode } from './workflow/workflow.ts';
import { agentSettings, enforceSettings, pricesOf, workflowOf } from './config.ts';
import { TaskStore } from './tasks/store.ts';
import { baseBranchLockReason, workflowLockReason } from './workflow/workflow.ts';
import { appConfigured, appTokens, factoryAppEnv, githubAccess } from './hosts/identity.ts';
import { runSetupFlow, suggestAppName } from './hosts/app-setup.ts';
import { envFilePath, loadEnvFile } from './env-file.ts';
import { configFile, POLICY_PATH } from './names.ts';
import { createTaskSystem } from './tasks/wiring.ts';
import { checkForUpdate, updateCheckWanted } from './update-check.ts';
import { COMMANDS, commandHelp, FULL_HELP, shortHelp } from './cli-help.ts';
import { didYouMean, errorText, out, warningText } from './ui.ts';
import { inContainer, inDesktopApp, SETUP_PORT } from './container.ts';
import { dashboardKey, signInLink } from './dashboard-key.ts';
import { acquireServeLock, readServeInfo, STALE_MS } from './serve-lock.ts';
import { stopContainers } from './agents/running.ts';
import { VERSION } from './version.ts';
import { findToken, loginImage, runLogin, TOKEN_NAME } from './agents/login.ts';


function die(msg: string): never {
  console.error(errorText(msg));
  process.exit(1);
}

function hostFor(p: ProjectConfig): GitHubHost {
  const access = githubAccess(p);
  if (access.via === 'tokens' && !process.env[p.tokenEnv]) console.error(warningText(`${p.tokenEnv} is not set; using unauthenticated GitHub API (public repos, low rate limit)`));
  return new GitHubHost({ apiUrl: p.apiUrl, repo: p.repo, token: () => access.token('read') });
}

/** Opens a page in the person's browser; when that fails, the printed address is still there. */
async function openInBrowser(url: string): Promise<void> {
  const program = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
  await realExec(program, [url], { timeoutMs: 10_000 }).catch(() => undefined);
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
      stop: { type: 'boolean', default: false },
      body: { type: 'string', default: '' },
      pipeline: { type: 'string' },
      'push-token-env': { type: 'string' },
      'tasks-at-once': { type: 'string' },
      'base-branch': { type: 'string' },
      'install-before-plan': { type: 'string' },
      'allow-unprotected-branch': { type: 'string' },
      'delete-branch': { type: 'string' },
      'github-login': { type: 'string' },
      'linear-team': { type: 'string' },
      'linear-key-env': { type: 'string' },
      'linear-label': { type: 'string' },
      'linear-state': { type: 'string', multiple: true },
      'linear-restart': { type: 'string' },
      'linear-sub-issues': { type: 'string' },
      'board-restart': { type: 'string' },
      'keep-status': { type: 'boolean', default: false },
      'linear-project': { type: 'string' },
      'linear-issues': { type: 'string' },
      board: { type: 'string' },
      'board-token-env': { type: 'string' },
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
      'review-tests': { type: 'string' },
      'local-ci': { type: 'string' },
      'fix-own-pr-ci': { type: 'string' },
      'test-first': { type: 'string' },
      plan: { type: 'string' },
      'test-approval': { type: 'string' },
      'guard-tests': { type: 'string' },
      'specialists-every-round': { type: 'string' },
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
  if (cmd === 'help' || (values.help && !cmd) || !cmd) {
    const topic = cmd === 'help' ? sub : undefined;
    if (topic === 'all') console.log(FULL_HELP);
    else if (topic) console.log(commandHelp(topic) ?? die(`no help for "${topic}". Run masna --help`));
    else console.log(shortHelp());
    return;
  }
  if (values.help) {
    console.log(commandHelp(cmd) ?? shortHelp());
    return;
  }
  const cfg = loadConfig();
  // Secrets kept in the factory's own .env file (exported variables win).
  const envFile = loadEnvFile(cfg.home);
  if (envFile.warning) console.error(warningText(`${envFile.warning}`));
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
        if (existing && existing.baseBranch !== p.baseBranch) {
          const ledger = await openLedger(cfg.home);
          try {
            const locked = baseBranchLockReason(await new TaskStore(ledger).inFlight(id));
            if (locked) die(`base branch not changed: ${locked}`);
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
          console.log(`${p.id}\t${p.repo}\t${p.mode}${p.mode === 'advisory' ? `(${p.advisoryChannel})` : ''}\tread:${p.tokenEnv}${p.writeTokenEnv ? `\twrite:${p.writeTokenEnv}` : ''}\tpolicy:${p.localPolicy ?? p.policyPath}${p.pipeline ? `\tpipeline:on(push:${p.pushTokenEnv}${p.linear ? `, linear:${p.linear.team}` : ''}${p.board ? `, board:${p.board.url}` : ''})` : ''}`);
        }
      } else die('usage: masna project add|set|list');
      return;
    }

    case 'policy': {
      if (sub === 'suggest') {
        const p = getProject(cfg, rest[0] ?? die('usage: masna policy suggest <project>'));
        const guess = await guessRepo(rootReader(p.repo, p.apiUrl)).catch((e: Error) => {
          console.error(warningText(`could not read ${p.repo} (${e.message.split('\n')[0].slice(0, 160)}), so the commands are left for you to fill in.`));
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
      const plainIO = terminalIO(interactive);
      const r = await runWizard(interactive && process.stdout.isTTY ? clackIO(plainIO) : plainIO, {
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
        dashboardPassword: (inDesktopApp() ? undefined : process.env.MASNA_DASHBOARD_PASSWORD) || undefined,
        webhookSecret: process.env.MASNA_WEBHOOK_SECRET || undefined,
        inContainer: inContainer(),
      };
      const db = await openDb(cfg.home);
      const problems = checkDeployment(cfg, settings, db.kind);
      if (problems.length) {
        await db.close();
        die(`cannot start ${cfg.deployment} deployment:\n  - ${problems.join('\n  - ')}`);
      }
      // Replicas of a team deployment share their Postgres on purpose; a SQLite home has one engine.
      const taken = db.kind === 'sqlite' ? await acquireServeLock(cfg.home, settings.port) : null;
      if (taken && 'heldBy' in taken) {
        await db.close();
        die(`Masna is already running on ${cfg.home} (port ${taken.heldBy.port}). Open http://localhost:${taken.heldBy.port}, or stop that one first.`);
      }
      // A first start needs no `masna setup`: the folder gets its masna.yml here, and never over one that is there.
      if (cfg.deployment === 'individual' && !fs.existsSync(configFile(cfg.home))) saveConfig(cfg);
      const ledger = await Ledger.open(db);
      await new SpendStore(ledger.db).backfill(); // agent runs from before cost tracking
      const publicUrl = process.env.MASNA_PUBLIC_URL?.replace(/\/+$/, '');
      const service = new FactoryService(cfg, ledger, { dashboardUrl: publicUrl });
      if (appConfigured()) console.log(`  ${out.dim('github'.padEnd(10))}Masna's GitHub App${cfg.githubApp?.slug ? ` (${cfg.githubApp.slug}[bot])` : ''} for every project`);
      else {
        for (const p of cfg.projects) {
          if (!process.env[p.tokenEnv]) console.error(warningText(`${p.id}: ${p.tokenEnv} is not set (unauthenticated, public repos only). Run masna github-app create to give Masna its own GitHub identity.`));
          if (p.mode === 'advisory' && !process.env[p.writeTokenEnv!]) console.error(warningText(`${p.id}: advisory mode but ${p.writeTokenEnv} is not set; nothing will be posted`));
        }
      }
      const actor = cfg.deployment === 'individual' ? localActor() : undefined;
      const localKey = settings.dashboardPassword ? undefined : dashboardKey(cfg.home);
      const server = createServer({ ...settings, service, dbKind: db.kind, secureCookies: publicUrl?.startsWith('https://'), actor, localKey, plan: cfg.deployment === 'individual' ? planReader() : undefined });
      server.listen(settings.port, settings.host, () => {
        const shown = settings.host === '0.0.0.0' ? 'localhost' : settings.host;
        const row = (label: string, value: string) => console.log(`  ${out.dim(label.padEnd(10))}${value}`);
        console.log(`${out.bold(`Masna ${VERSION}`)}  ${out.cyan(`http://${shown}:${settings.port}`)}  ${out.dim(`(${cfg.deployment}, ${db.kind})`)}`);
        row('projects', cfg.projects.map((p) => `${p.id} (${p.mode})`).join(', ') || 'none yet: masna setup, or Settings on the dashboard');
        row('polling', `${settings.pollSeconds ? `every ${settings.pollSeconds}s` : 'off'}   webhooks: ${settings.webhookSecret ? 'POST /webhook/github' : 'off (no MASNA_WEBHOOK_SECRET)'}`);
        row('login', settings.dashboardPassword ? 'password' : 'by link, on this computer only');
        // A link signs in whoever opens it: it goes to a person at a terminal, never into a log.
        if (localKey && !inDesktopApp()) {
          if (process.stdout.isTTY) row('sign in', out.cyan(signInLink(publicUrl ?? `http://${shown}:${settings.port}`, localKey)));
          else row('sign in', `run ${CLI} open for a link`);
        }
        if (service.tasks) row('tasks', `on for ${cfg.projects.filter((p) => p.pipeline).map((p) => p.id).join(', ')}; approving as ${actor ?? '(nobody: set MASNA_USER)'}`);
        if (updateCheckWanted({ tty: Boolean(process.stdout.isTTY) })) void checkForUpdate(cfg.home).then((m) => m && console.log(warningText(m, out)));
      });
      service.start({ pollSeconds: settings.pollSeconds });
      const leave = () => {
        stopContainers();
        taken?.lock.release();
        process.exit(0);
      };
      const shutdown = () => {
        service.stop();
        server.close(() => void ledger.close().then(leave));
        setTimeout(leave, 5000).unref();
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
      // Windows has no such signals between programs, so the desktop app asks with a message there.
      (process as { parentPort?: NodeJS.EventEmitter }).parentPort?.on('message', (e: { data?: unknown }) => {
        if (e.data === 'stop') shutdown();
      });
      return;
    }

    case 'open': {
      const info = readServeInfo(cfg.home);
      const running = info !== null && Math.abs(Date.now() - info.beat) <= STALE_MS;
      const port = Number(values.port ?? (running ? info.port : (process.env.PORT ?? 4600)));
      const base = process.env.MASNA_PUBLIC_URL?.replace(/\/+$/, '') ?? `http://127.0.0.1:${port}`;
      const link = process.env.MASNA_DASHBOARD_PASSWORD ? base : signInLink(base, dashboardKey(cfg.home));
      if (values.json) return void console.log(JSON.stringify({ url: link, running }));
      if (!running) console.error(warningText(`Masna does not seem to be running on ${cfg.home}: start it with ${CLI} serve, or open the app.`));
      console.log(link);
      // At a terminal on this computer, the browser opens too. In the Docker image there is none to open.
      if (process.stdout.isTTY && !inContainer()) await openInBrowser(link);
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
        console.error(warningText('policy enables the LLM classifier but no API key is set; running rules only'));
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
          let own = wf;
          try {
            own = withPlanMode(withTestFirst(wf, values['test-first']), values.plan);
          } catch (e) {
            die((e as Error).message);
          }
          const t = await sys.store.create({ project: p.id, source: 'dashboard', title: c.title, body: c.body, workflow: own });
          await ledger.enqueue(p.id, t.id, 'task', 'cli: new task');
          console.log(`task #${t.num} created. A running masna serve plans it next; follow it with: masna task show ${p.id}#${t.num}`);
        } else if (c.kind === 'list') {
          const list = await sys.store.list(c.project);
          if (values.json) return console.log(JSON.stringify(list, null, 2));
          if (!list.length) console.log('no tasks yet: masna task new <project> <title>');
          for (const t of list) console.log(`#${t.num}\t${t.project}\t${stateLabel(t.state)}\t${t.linearKey ?? ''}\t${t.title}`);
        } else {
          const named = c.project ?? null;
          const found = (await sys.store.list(named ?? undefined)).filter((x) => x.num === c.num);
          if (found.length > 1) die(`more than one project has a task #${c.num}: say ${found.map((x) => `${x.project}#${x.num}`).join(' or ')}`);
          const t = found[0] ?? die(`no task ${named ?? ''}#${c.num}`);
          if (c.kind === 'show') {
            if (values.json) return console.log(JSON.stringify({ task: t, runs: await sys.store.runs(t.id) }, null, 2));
            console.log(`#${t.num} ${t.title}\n${stateLabel(t.state)}${t.stuckReason ? `: ${t.stuckReason}` : ''}  (${t.project}${t.linearUrl ? `, ${t.linearUrl}` : ''}${t.prUrl ? `, ${t.prUrl}` : ''})`);
            if (t.plan) console.log(`\n--- plan${t.approvedBy ? ` (approved by ${t.approvedBy})` : ''} ---\n${t.plan}`);
            for (const o of overlapsOf(t, await sys.store.list(t.project))) console.log(`\n! #${o.task} ${o.title} (${stateLabel(o.state)}${o.pr ? `, PR #${o.pr.number}` : ''}) is not merged yet and also changes ${o.files.join(', ')}`);
            if (t.findings.length) console.log(`\n--- findings ---\n${t.findings.map((f) => `[${f.priority ? `P${f.priority} ` : ''}${f.severity}]${f.foundBy ? ` (${f.foundBy})` : ''} ${f.file ?? ''}${f.lines ? `:${f.lines[0]}-${f.lines[1]}` : ''} ${f.message.split('\n')[0]}`).join('\n')}`);
          } else if (c.kind === 'approve' || c.kind === 'revise') {
            if (cfg.deployment === 'team') die('in a team deployment, approve on the Linear issue or by moving the board card');
            const actor = localActor() ?? die('set MASNA_USER to your email (or git user.email) to approve');
            const r = c.kind === 'approve' ? await sys.pipeline.approve(t.id, { email: actor }) : await sys.pipeline.revise(t.id, (c as { notes: string }).notes, { email: actor });
            if (!r.ok) die(`${actor} cannot do that: ${r.reason}`);
            console.log(c.kind === 'approve' ? `#${t.num} approved by ${actor}; a running masna serve builds it next.` : `#${t.num} sent back for a new plan.`);
          } else if (c.kind === 'tests') {
            const view = await sys.pipeline.testView(t.id);
            if (values.json) return console.log(JSON.stringify(view, null, 2));
            if (!view) return console.log(`#${t.num} has no tests written first.`);
            console.log(`Tests written first: ${view.phase}${view.note ? ` (${view.note})` : ''}`);
            for (const x of view.cases) console.log(`  - ${x.name}${x.hidden ? ' (hidden)' : ''}`);
            for (const d of view.waiting?.disputes ?? []) console.log(`\n! The agent says ${d.test} is wrong: ${d.reason}`);
            for (const f of view.files) console.log(`\n--- ${f.path}${f.hidden ? ' (hidden from the builder)' : ''} ---\n${f.content}`);
          } else if (c.kind === 'tests-approve' || c.kind === 'tests-revise') {
            if (cfg.deployment === 'team') die('approving tests is not available in a team deployment yet');
            const actor = localActor() ?? die('set MASNA_USER to your email (or git user.email) to approve');
            const r = c.kind === 'tests-approve' ? await sys.pipeline.approveTests(t.id, { email: actor }) : await sys.pipeline.reviseTests(t.id, (c as { notes: string }).notes, { email: actor });
            if (!r.ok) die(`${actor} cannot do that: ${r.reason}`);
            console.log(c.kind === 'tests-approve' ? `#${t.num}: tests approved; a running masna serve carries on.` : `#${t.num}: the test writer gets your notes.`);
          } else if (c.kind === 'note') {
            if (cfg.deployment === 'team') die('notes to agents are not available in a team deployment yet');
            const actor = localActor() ?? die('set MASNA_USER to your email (or git user.email) to send a note');
            const r = await sys.pipeline.note(t.id, { email: actor }, c.notes, values.stop);
            if (!r.ok) die(`${actor} cannot do that: ${r.reason}`);
            console.log(r.heard === 'now' ? `#${t.num}: the working agent gets your ${values.stop ? 'words and stops to follow them' : 'note'}.` : `#${t.num}: no agent that takes notes mid-run is working now; the next one gets yours.`);
          } else if (c.kind === 'back-to-plan') {
            const r = await sys.pipeline.backToPlan(t.id, who);
            if (!r.ok) die(r.reason);
            console.log(`#${t.num} is back at its plan: approve it, or ask for changes`);
          } else if (c.kind === 'pause' || c.kind === 'resume') {
            const r = await sys.pipeline[c.kind](t.id, who);
            if (!r.ok) die(r.reason);
            console.log(c.kind === 'pause' ? `#${t.num} paused: the agent working now finishes, and nothing new starts.` : `#${t.num} resumed; a running masna serve carries on.`);
          } else if (c.kind === 'retry') {
            const r = await sys.pipeline.retry(t.id, who);
            console.log(r ? `#${t.num} resumes at: ${stateLabel(r.state)}.` : `#${t.num} is not stuck (${stateLabel(t.state)}).`);
          } else {
            const r = await sys.pipeline.cancel(t.id, who, { keepStatus: values['keep-status'] });
            console.log(r ? `#${t.num} cancelled.` : `#${t.num} is already ${stateLabel(t.state)}.`);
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
        for (const p of piped.filter((x) => x.agent?.image)) console.log(`by hand ${p.id}: ${p.agent!.image} (not built or checked by Masna)`);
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
      const { images, byHand } = wantedImages(cfg);
      for (const h of byHand) console.log(`skipping ${h.project}: agent.image ${h.image} is set by hand.`);
      for (const w of images) {
        console.log(`building ${w.tag}: ${describeSource(w.src)}${w.projects.length ? ` for ${w.projects.join(', ')}` : ''} (a few minutes the first time)…`);
        const progress = terminalProgress();
        const failed = await progress.track(`Building ${w.tag}`, () => buildImage(realExec, w, { onStep: (step) => progress.step(`Building ${w.tag}: ${step}`) }));
        if (failed) die(`docker build failed for ${w.tag}:\n${failed}`);
      }
      console.log(`built ${images.map((w) => w.tag).join(', ') || 'nothing'}.`);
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
        console.log(`${out.bold('Masna doctor')}\n\n${formatChecks(rep.checks, out, process.stdout.isTTY ? Math.min(process.stdout.columns || 100, 110) : 0)}\n`);
        const summary = checksSummary(rep.checks);
        if (rep.ready) console.log(out.green(`Ready: open the dashboard and start a task.${summary === 'all good' ? '' : ` (${summary})`}`));
        else if (rep.ok) console.log(out.yellow(`${summary}. Nothing is broken; finish the warnings above to start tasks.`));
        else console.log(`${out.red(summary)}. ${CLI} setup walks you through them.`);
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
        if (!inContainer()) await openInBrowser(flow.url);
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
          console.log('No GitHub App: projects use their token env vars. Run masna github-app create to give Masna its own identity.');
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
      console.log(k.on ? `kill switch ON for ${scope}: nothing auto-merges; every PR needs a person. A running Masna takes back queued auto-merges within about 30 seconds.` : `kill switch off for ${scope}.`);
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
      {
        const guess = didYouMean(cmd, COMMANDS);
        die(`unknown command "${cmd}"${guess ? `. Did you mean masna ${guess}?` : ''}\nRun masna --help to see the commands.`);
      }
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
    const branch = await baseBranchOf(p, host);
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
