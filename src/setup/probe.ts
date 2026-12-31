// The real probes behind the setup checks: this machine, Docker, GitHub, Linear and the repos'
// policies. `masna doctor`, `masna setup` and the dashboard's Get started card share them.

import fs from 'node:fs';
import { appOutDir, appSrcDir, dashboardBundleCheck } from '../api/static.ts';
import { realExec, Sandbox, type Exec } from '../agents/runner.ts';
import { ACT_IMAGE } from '../ci/local.ts';
import { localActor, type DoctorProbe } from '../cli-tasks.ts';
import { workflowOf, type FactoryConfig, type ProjectConfig, baseBranchOf } from '../config.ts';
import { configFile } from '../names.ts';
import { CLI } from './cli-name.ts';
import { loadPolicy } from '../gate.ts';
import { GitHubHost, GitHubWriter } from '../hosts/github.ts';
import { appConfigured, githubAccess, type GitHubAccess } from '../hosts/identity.ts';
import { BoardClient } from '../board/client.ts';
import { LinearClient } from '../linear/client.ts';
import { envFilePath } from '../env-file.ts';
import { silentProgress, type Progress } from '../progress.ts';
import { homeShared } from './home-path.ts';
import { inContainer } from '../container.ts';
import { machineChecks, report, setupChecks, type MachineProbe, type SetupCheck, type SetupReport } from './checks.ts';

function readHost(p: ProjectConfig): GitHubHost {
  const access = githubAccess(p);
  return new GitHubHost({ apiUrl: p.apiUrl, repo: p.repo, token: () => access.token('read') });
}

export function realMachineProbe(cfg: FactoryConfig, o: { exec?: Exec; serving?: boolean; port?: number } = {}): MachineProbe & { serveUrl: string } {
  const exec = o.exec ?? realExec;
  let envFileText: string | null = null;
  try {
    envFileText = fs.readFileSync(envFilePath(cfg.home), 'utf8');
  } catch {
    envFileText = null;
  }
  const serveUrl = `http://127.0.0.1:${o.port ?? Number(process.env.PORT ?? 4600)}`;
  return {
    serveUrl,
    nodeVersion: process.versions.node,
    has: async (command) => (await exec(command, ['--version'], { timeoutMs: 10_000 })).code !== 127,
    dockerUp: () => new Sandbox(exec, 'unused').available(),
    configExists: fs.existsSync(configFile(cfg.home)),
    envFileText,
    appConfigured: appConfigured(),
    actor: localActor(),
    dashboard: dashboardBundleCheck(appOutDir(), appSrcDir()),
    serving: o.serving,
    ...(inContainer() ? { homeShared: () => homeShared(cfg.home, exec) } : {}),
  };
}

/** Whether `masna serve` answers on this machine. */
export async function serving(url: string): Promise<boolean> {
  try {
    const r = await fetch(`${url}/api/session`, { signal: AbortSignal.timeout(1500) });
    return r.status < 500;
  } catch {
    return false;
  }
}

/** The exact version from the lockfile when there is one, else the one package.json asks for. */
export function playwrightVersion(manifest: string | null, lock: string | null): string | null {
  try {
    const m = manifest ? JSON.parse(manifest) : {};
    const asked = m.devDependencies?.['@playwright/test'] ?? m.dependencies?.['@playwright/test'];
    if (!asked) return null;
    const locked = lock ? JSON.parse(lock).packages?.['node_modules/@playwright/test']?.version : undefined;
    return /\d+\.\d+\.\d+/.exec(String(locked ?? asked))?.[0] ?? null;
  } catch {
    return null;
  }
}

export function realDoctorProbe(exec: Exec = realExec): DoctorProbe {
  const sb = new Sandbox(exec, 'unused');
  return {
    dockerUp: () => sb.available(),
    imagePresent: (image) => new Sandbox(exec, image).imagePresent(),
    branchProtected: async (p, token) => {
      const branch = await baseBranchOf(p, readHost(p));
      return new GitHubWriter({ apiUrl: p.apiUrl, repo: p.repo, token }).branchProtected(branch);
    },
    testCommand: async (p) => (await loadPolicy(p, readHost(p))).policy.pipeline.testCommand ?? null,
    installCommand: async (p) => (await loadPolicy(p, readHost(p))).policy.pipeline.installCommand ?? null,
    playwrightVersion: async (p) => {
      const host = readHost(p);
      const branch = await baseBranchOf(p, host);
      return playwrightVersion(await host.readFile(branch, 'package.json'), await host.readFile(branch, 'package-lock.json'));
    },
    linearStates: async (p, key) => (await new LinearClient({ apiKey: key }).teamStates(p.linear!.team)).map((s) => s.name),
    boardColumns: async (p, token) => (await new BoardClient({ token, boardUrl: p.board!.url, apiUrl: p.apiUrl }).board()).columns.map((c) => c.name),
  };
}

/** Local CI runs act in a container: one line per project that has it on. */
async function localCiChecks(cfg: FactoryConfig, dockerUp: () => Promise<boolean>): Promise<SetupCheck[]> {
  const projects = cfg.projects.filter((p) => p.pipeline && workflowOf(p).settings.localCi);
  if (!projects.length) return [];
  const ok = await dockerUp();
  return projects.map((p) => ({
    id: 'local-ci',
    project: p.id,
    status: ok ? 'ok' : 'fix',
    line: ok ? `local CI: act runs in a container (built on first use: ${ACT_IMAGE})` : 'local CI is on but Docker is not running: start Docker (act runs in a container)',
    ...(ok ? {} : { fix: { who: 'you' as const } }),
  }));
}

/** Asks Docker once per run: the machine, the pipeline and local CI checks all want to know. */
function once<T>(f: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | null = null;
  return () => (p ??= f());
}

/** The probes, each telling `progress` what it is waiting on (Docker, GitHub, Linear). */
export function trackedProbes(machine: MachineProbe, doctor: DoctorProbe, progress: Progress): { machine: MachineProbe; doctor: DoctorProbe; dockerUp: () => Promise<boolean> } {
  const dockerUp = once(() => progress.track('Checking that Docker is running', () => machine.dockerUp()));
  const access = doctor.access ?? ((p: ProjectConfig) => githubAccess(p));
  return {
    dockerUp,
    machine: { ...machine, dockerUp, has: (command) => progress.track(`Looking for ${command}`, () => machine.has(command)) },
    doctor: {
      ...doctor,
      dockerUp,
      imagePresent: (image) => progress.track(`Looking for the agent image ${image}`, () => doctor.imagePresent(image)),
      branchProtected: (p, token) => progress.track(`Checking branch protection on ${p.repo}`, () => doctor.branchProtected(p, token)),
      testCommand: (p) => progress.track(`Reading the policy of ${p.repo}`, () => doctor.testCommand(p)),
      installCommand: (p) => progress.track(`Reading the policy of ${p.repo}`, () => doctor.installCommand(p)),
      linearStates: (p, key) => progress.track(`Reading Linear team ${p.linear?.team ?? ''}`, () => doctor.linearStates(p, key)),
      boardColumns: (p, token) => progress.track('Reading the GitHub board', () => doctor.boardColumns(p, token)),
      access: (p): GitHubAccess => {
        const a = access(p);
        return {
          via: a.via,
          token: (kind) => progress.track(`Signing in to GitHub for ${p.repo}`, () => a.token(kind)),
          source: (kind) => a.source(kind),
          author: () => a.author(),
        };
      },
    },
  };
}

/** Every setup check with the real probes. `full: false` skips the network (GitHub, Linear) for a quick look. */
export async function runSetupChecks(cfg: FactoryConfig, o: { full?: boolean; checkServe?: boolean; port?: number; exec?: Exec; progress?: Progress } = {}): Promise<SetupReport> {
  const exec = o.exec ?? realExec;
  const progress = o.progress ?? silentProgress;
  const real = realMachineProbe(cfg, { exec, port: o.port });
  const { machine, doctor, dockerUp } = trackedProbes(real, realDoctorProbe(exec), progress);
  try {
    if (o.checkServe) machine.serving = await progress.track(`Checking whether ${CLI} serve is running`, () => serving(real.serveUrl));
    const checks = o.full === false
      ? await machineChecks(cfg, process.env, machine)
      : [...(await setupChecks(cfg, process.env, machine, doctor, machine.actor)), ...(await localCiChecks(cfg, dockerUp))];
    return report(checks, cfg);
  } finally {
    progress.done();
  }
}
