// The setup checks behind `masna doctor`, `masna setup` and the dashboard's Get started card.
//
// The machine and the factory home are checked first, so a fresh install gets useful answers
// before any project exists: Node, git, Docker, the agents' credential, the GitHub App, the
// dashboard bundle, the person who approves plans, and whether there is a project at all. Then
// each project's pipeline checks follow (pipelineDoctor) and the enforce checks. Every check has a
// stable id and, when it fails, says who can fix it: you (a browser, a sign-in or a secret), a
// command, or a change to the project's repo. Secret values are never read into the output.

import { projectCredentials, runsOnFreeModelsOnly, stepSetup, workflowOf, type FactoryConfig, type ProjectConfig } from '../config.ts';
import { MODEL_STEP_NAMES, MODEL_STEPS, stepRuns, type ModelStep } from '../workflow/workflow.ts';
import { isFreeOpenCodeModel } from '../agents/kinds.ts';
import { pipelineDoctor, type DoctorCheck, type DoctorFix, type DoctorProbe } from '../cli-tasks.ts';
import { CLI } from './cli-name.ts';
import { isKeyName } from './env-file-edit.ts';
import { plain, SYMBOL, type Colors } from '../ui.ts';

export type CheckStatus = 'ok' | 'warn' | 'fix';

export interface SetupCheck {
  /** Stable name, e.g. "docker" or "agent-image". Together with project it names one check. */
  id: string;
  /** The project id, or "-" for the factory itself. */
  project: string;
  status: CheckStatus;
  line: string;
  fix?: DoctorFix;
  /** The env var this check is about, when a missing one can be saved from the dashboard. */
  env?: string;
  /** The line without its terminal command, for the dashboard where a button does it. */
  brief?: string;
}

export interface SetupReport {
  /** True when nothing needs fixing (warnings allowed). */
  ok: boolean;
  /** True once Masna can run a task end to end: no fixes, a GitHub App, and a project with the pipeline on. */
  ready: boolean;
  checks: SetupCheck[];
}

/** What the factory-level checks need to know about this machine. Injected so tests need no Docker. */
export interface MachineProbe {
  nodeVersion: string;
  /** Whether a command exists on PATH (git, docker, claude). */
  has(command: string): Promise<boolean>;
  dockerUp(): Promise<boolean>;
  /** Whether masna.yml exists in the factory home. */
  configExists: boolean;
  /** The text of $MASNA_HOME/.env, or null when there is none. Only used to spot commented-out names. */
  envFileText: string | null;
  appConfigured: boolean;
  actor: string | undefined;
  dashboard: { ok: boolean; message: string };
  /** Whether `serve` answers; undefined when not checked (the server asking itself). */
  serving?: boolean;
  /**
   * Only in Masna's Docker image: whether the host's Docker sees the factory home at the same path
   * (null when it could not be checked). Undefined everywhere else.
   */
  homeShared?: () => Promise<boolean | null>;
}

/** Names the dashboard's key form takes; any other is set in .env by hand. */
const dashboardHints = (c: Pick<SetupCheck, 'env' | 'brief'>): Pick<SetupCheck, 'env' | 'brief'> => ({
  ...(c.env && isKeyName(c.env) ? { env: c.env } : {}),
  ...(c.brief ? { brief: c.brief } : {}),
});

const MIN_NODE = 24;

/** The env var names the agents sign in with: every project's, or the default when there is none. */
export function agentCredentials(cfg: FactoryConfig): string[] {
  const names = new Set<string>();
  for (const p of cfg.projects) {
    for (const name of projectCredentials(p)) names.add(name);
  }
  if (!names.size) names.add('CLAUDE_CODE_OAUTH_TOKEN');
  return [...names];
}

/**
 * The env vars only a challenger signs in with. They are optional: without one, a second session of
 * the reviewer's agent challenges instead. `chosen`: a project names that challenger in its workflow.
 */
export function challengerCredentials(cfg: FactoryConfig): { name: string; chosen: boolean }[] {
  const required = new Set(agentCredentials(cfg));
  const out = new Map<string, boolean>();
  for (const p of cfg.projects) {
    const { review, challenger } = workflowOf(p).settings;
    if (!p.pipeline || review !== 'debate') continue;
    const who = stepSetup(p, workflowOf(p).settings, 'challenge');
    if (who.model && who.kind === 'opencode' && isFreeOpenCodeModel(who.model)) continue;
    if (!required.has(who.credentialEnv)) out.set(who.credentialEnv, (out.get(who.credentialEnv) ?? false) || Boolean(challenger ?? workflowOf(p).settings.models.challenge));
  }
  return [...out].map(([name, chosen]) => ({ name, chosen }));
}

/** True when .env has the name only on a commented-out line, like "# NAME=...". */
export function commentedOut(envFileText: string | null, name: string): boolean {
  if (!envFileText) return false;
  const lines = envFileText.split(/\r?\n/);
  const active = lines.some((l) => new RegExp(`^\\s*(export\\s+)?${name}\\s*=`).test(l));
  return !active && lines.some((l) => new RegExp(`^\\s*#+\\s*(export\\s+)?${name}\\s*=`).test(l));
}

/** The steps OpenCode is on that have no model: it never picks one for itself here. */
function stepsWithoutModel(p: ProjectConfig): ModelStep[] {
  const s = workflowOf(p).settings;
  return MODEL_STEPS.filter((step) => {
    const who = stepSetup(p, s, step);
    return stepRuns(s, step) && who.kind === 'opencode' && !who.model;
  });
}

/** The factory-level checks: everything that does not depend on a project. */
export async function machineChecks(cfg: FactoryConfig, env: Record<string, string | undefined>, m: MachineProbe): Promise<SetupCheck[]> {
  const out: SetupCheck[] = [];
  const add = (id: string, status: CheckStatus, line: string, fix?: DoctorFix, more: Pick<SetupCheck, 'env' | 'brief'> = {}) => out.push({ id, project: '-', status, line, ...(status !== 'ok' && fix ? { fix } : {}), ...(status !== 'ok' ? dashboardHints(more) : {}) });

  const major = Number(m.nodeVersion.replace(/^v/, '').split('.')[0]);
  add('node', major >= MIN_NODE ? 'ok' : 'fix', major >= MIN_NODE ? `Node ${m.nodeVersion} is new enough.` : `Node ${m.nodeVersion} is too old: Masna needs Node ${MIN_NODE} or newer (https://nodejs.org).`, { who: 'you' });

  const git = await m.has('git');
  add('git', git ? 'ok' : 'fix', git ? 'git is installed.' : 'git is not installed: install it (https://git-scm.com).', { who: 'you' });

  if (!(await m.has('docker'))) add('docker', 'fix', 'Docker is not installed: install Docker Desktop (or the docker engine). Agents only ever run in containers.', { who: 'you' });
  else {
    const up = await m.dockerUp();
    add('docker', up ? 'ok' : 'fix', up ? 'Docker is running.' : `Docker is not running: start Docker Desktop (or the docker daemon).${process.platform === 'linux' ? DOCKER_GROUP : process.platform === 'win32' ? DOCKER_WINDOWS : ''}`, { who: 'you' });
  }

  if (m.homeShared) {
    const shared = await m.homeShared();
    if (shared === true) add('home-path', 'ok', `Docker sees ${cfg.home} at the same path, so agents get the task's files.`);
    else add('home-path', 'fix', shared === false
      ? `Docker does not see ${cfg.home} at the same path, so agents would start in an empty folder. Mount it with the same path on both sides (-v "$HOME/.masna:$HOME/.masna" -e MASNA_HOME="$HOME/.masna").`
      : `Could not check that Docker sees ${cfg.home} at the same path (is the Docker socket mounted?).`, { who: 'you' });
  }

  add('home', m.configExists ? 'ok' : 'fix', m.configExists ? `Masna's folder is ${cfg.home} (${cfg.deployment}).` : `No masna.yml in ${cfg.home} yet.`, { who: 'cli', command: `${CLI} setup` });

  for (const name of agentCredentials(cfg)) {
    if (env[name]) {
      add('agent-credential', 'ok', `${name} is set (the agents sign in with it).`);
      continue;
    }
    if (runsOnFreeModelsOnly(cfg.projects, name)) {
      add('agent-credential', 'ok', `${name} is not set, which is fine: OpenCode runs only free models here.`);
      continue;
    }
    const how = name === 'CLAUDE_CODE_OAUTH_TOKEN'
      ? `Run ${CLI} agent login: it signs Claude in from the agents' image and saves the token (or run claude setup-token yourself and store it with ${CLI} env set ${name}).`
      : `Store it with ${CLI} env set ${name}.`;
    const why = commentedOut(m.envFileText, name) ? `${name} is commented out in .masna/.env, so the agents cannot sign in.` : `${name} is not set: the agents cannot sign in.`;
    add('agent-credential', 'fix', `${why} ${how}`, { who: 'you', command: name === 'CLAUDE_CODE_OAUTH_TOKEN' ? `${CLI} agent login` : `${CLI} env set ${name}` }, { env: name, brief: why });
  }
  for (const { name, chosen } of challengerCredentials(cfg)) {
    if (env[name]) add('agent-credential', 'ok', `${name} is set (the challenger signs in with it).`);
    else add('agent-credential', chosen ? 'warn' : 'ok', `${name} is not set, which is fine: a second session of the reviewer's agent challenges reviews instead.`, { who: 'you', command: `${CLI} env set ${name}` }, { env: name });
  }

  for (const p of cfg.projects.filter((x) => x.pipeline)) {
    const missing = stepsWithoutModel(p);
    if (!missing.length) continue;
    const command = `${CLI} project set ${p.id} --model default=<provider/model>`;
    out.push({ id: 'agent-model', project: p.id, status: 'fix', line: `${p.id}: choose an OpenCode model for ${missing.map((s) => MODEL_STEP_NAMES[s]).join(', ')} (dashboard Workflow page, or ${command}).`, fix: { who: 'you', command }, brief: `${p.id}: choose an OpenCode model for ${missing.map((s) => MODEL_STEP_NAMES[s]).join(', ')}.` });
  }

  add('github-app', m.appConfigured ? 'ok' : 'fix', m.appConfigured
    ? `Masna has its own GitHub App${cfg.githubApp?.slug ? ` (${cfg.githubApp.slug}[bot])` : ''}.`
    : `Masna has no GitHub App yet: on the dashboard open Settings and press Connect GitHub, or run ${CLI} github-app create. You confirm it on GitHub, then install it on your repos.`, { who: 'you', command: `${CLI} github-app create` }, { brief: 'Masna has no GitHub App yet. You confirm it on GitHub, then install it on your repos.' });

  const inImage = Boolean(m.homeShared);
  add('approver', m.actor ? 'ok' : 'fix', m.actor ? `You approve plans as ${m.actor}.` : inImage ? 'Nobody to approve plans as: set MASNA_USER to your email (in compose.yaml, or with masna env set MASNA_USER).' : 'Nobody to approve plans as: set your git email, or MASNA_USER in .masna/.env.', { who: 'you', command: inImage ? `${CLI} env set MASNA_USER` : 'git config --global user.email you@example.com' }, { brief: 'Masna does not know who approves plans. Your email goes with each approval.' });

  add('dashboard', m.dashboard.ok ? 'ok' : 'warn', m.dashboard.ok ? 'The dashboard is built.' : `The ${m.dashboard.message}.`.replace('The dashboard not built', 'The dashboard is not built'), { who: 'cli', command: 'npm run dashboard:build' });

  if (m.serving !== undefined) {
    add('serve', m.serving ? 'ok' : 'warn', m.serving ? 'Masna is running.' : `Masna is not running: start it with ${CLI} serve (dashboard on http://127.0.0.1:4600).`, { who: 'cli', command: `${CLI} serve` });
  }

  if (!cfg.projects.length) {
    add('project', 'fix', `No projects yet: add the repo Masna should work on (dashboard Settings, Add project, or ${CLI} project add <id> --repo owner/name).`, { who: 'cli', command: `${CLI} project add <id> --repo owner/name` }, { brief: 'No projects yet: add the repo Masna should work on.' });
  } else if (!cfg.projects.some((p) => p.pipeline)) {
    const id = cfg.projects[0].id;
    add('project', 'warn', `${cfg.projects.length} project${cfg.projects.length > 1 ? 's' : ''}, none with the task pipeline on, so Masna only judges PRs. To let it build tasks: ${CLI} project set ${id} --pipeline on --stack node.`, { who: 'cli', command: `${CLI} project set ${id} --pipeline on --stack node` }, { brief: `${cfg.projects.length} project${cfg.projects.length > 1 ? 's' : ''}, none with the task pipeline on, so Masna only judges PRs. Turn it on to let Masna build tasks.` });
  } else add('project', 'ok', `Task pipeline on for ${cfg.projects.filter((p) => p.pipeline).map((p) => p.id).join(', ')}.`);
  return out;
}

/** The factory's lines from pipelineDoctor duplicate the machine checks; keep only the projects' own. */
/** On Linux a new Docker answers only root and its own group, which looks the same from here. */
const DOCKER_GROUP = ' If it is running, let your user use it: sudo usermod -aG docker $USER, then log out and back in.';
const DOCKER_WINDOWS = ' If it runs, right-click its icon near the clock and choose "Switch to Linux containers".';
const MACHINE_IDS = new Set(['docker', 'approver', 'pipeline']);

export function fromDoctor(c: DoctorCheck): SetupCheck {
  const status: CheckStatus = !c.ok ? 'fix' : c.warn || /^WARNING/.test(c.line) ? 'warn' : 'ok';
  return { id: c.id ?? 'pipeline', project: c.project, status, line: c.line, ...(c.fix && status !== 'ok' ? { fix: c.fix } : {}), ...(status !== 'ok' ? dashboardHints(c) : {}) };
}

/** Machine checks, then each pipeline project's (skipped when the machine is not ready to probe them). */
export async function setupChecks(cfg: FactoryConfig, env: Record<string, string | undefined>, machine: MachineProbe, doctor: DoctorProbe, actor: string | undefined): Promise<SetupCheck[]> {
  const checks = await machineChecks(cfg, env, machine);
  const credential = new Set(checks.filter((c) => c.id === 'agent-credential').map((c) => c.line.split(' ')[0]));
  for (const c of await pipelineDoctor(cfg, env, doctor, actor)) {
    if (c.project === '-' && MACHINE_IDS.has(c.id ?? '')) continue;
    // The agents' credential is checked once above, by name, for every project.
    if (c.id === 'agent-credential' && [...credential].some((n) => c.line.startsWith(`${n} `))) continue;
    checks.push(fromDoctor(c));
  }
  return checks;
}

export function report(checks: SetupCheck[], cfg: Pick<FactoryConfig, 'projects'>): SetupReport {
  const ok = !checks.some((c) => c.status === 'fix');
  const app = checks.some((c) => c.id === 'github-app' && c.status === 'ok');
  return { ok, ready: ok && app && cfg.projects.some((p) => p.pipeline), checks };
}

/** Text for the terminal: one line per check, with the fix command under a failing one. */
/**
 * The checks as `masna doctor` prints them: Masna's own first, then one group per project, each line
 * marked ✓ (ok), ! (warning) or ✗ (to fix), with the command that fixes it underneath.
 */
export function formatChecks(checks: SetupCheck[], c: Colors = plain, width = 0): string {
  const mark = { ok: c.green(SYMBOL.ok), warn: c.yellow(SYMBOL.warn), fix: c.red(SYMBOL.fix) } as const;
  const groups = new Map<string, SetupCheck[]>();
  for (const check of checks) groups.set(check.project, [...(groups.get(check.project) ?? []), check]);
  const order = [...groups.keys()].sort((a, b) => Number(a !== '-') - Number(b !== '-'));
  const blocks: string[] = [];
  for (const project of order) {
    const lines = project === '-' ? [] : [c.bold(project)];
    for (const check of groups.get(project)!) {
      lines.push(`  ${mark[check.status]} ${wrap(check.line, width && width - 4, 4)}`);
      if (check.status !== 'ok' && check.fix?.command && !check.line.includes(check.fix.command)) lines.push(c.dim(`    ${SYMBOL.hint} ${check.fix.command}`));
    }
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n');
}

/** Wraps text at word breaks to `width` columns, starting each line after the first with `indent` spaces; 0 = no wrap. */
export function wrap(text: string, width: number, indent: number): string {
  const len = (t: string) => t.replace(/\x1b\[[0-9;]*m/g, '').length; // colour codes take no room
  if (!width || len(text) <= width) return text;
  const room = Math.max(20, width);
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && len(line) + 1 + len(word) > room) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.join(`\n${' '.repeat(indent)}`);
}

/** "1 to fix, 2 warnings", or "all good". */
export function checksSummary(checks: SetupCheck[]): string {
  const fix = checks.filter((x) => x.status === 'fix').length;
  const warn = checks.filter((x) => x.status === 'warn').length;
  const parts = [fix && `${fix} to fix`, warn && `${warn} warning${warn === 1 ? '' : 's'}`].filter(Boolean);
  return parts.length ? parts.join(', ') : 'all good';
}
