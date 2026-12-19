// The real probes behind the setup checks: this machine, Docker, GitHub, Linear and the repos'
// policies. `masna doctor`, `masna setup` and the dashboard's Get started card share them.

import fs from 'node:fs';
import { appOutDir, appSrcDir, dashboardBundleCheck } from '../api/static.ts';
import { realExec, Sandbox, type Exec } from '../agents/runner.ts';
import { ACT_IMAGE, LocalCi } from '../ci/local.ts';
import { localActor, type DoctorProbe } from '../cli-tasks.ts';
import { workflowOf, type FactoryConfig, type ProjectConfig } from '../config.ts';
import { configFile } from '../names.ts';
import { loadPolicy } from '../gate.ts';
import { GitHubHost, GitHubWriter } from '../hosts/github.ts';
import { appConfigured, githubAccess } from '../hosts/identity.ts';
import { LinearClient } from '../linear/client.ts';
import { envFilePath } from '../env-file.ts';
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

export function realDoctorProbe(exec: Exec = realExec): DoctorProbe {
  const sb = new Sandbox(exec, 'unused');
  return {
    dockerUp: () => sb.available(),
    imagePresent: (image) => new Sandbox(exec, image).imagePresent(),
    branchProtected: async (p, token) => {
      const branch = await readHost(p).getDefaultBranch();
      return new GitHubWriter({ apiUrl: p.apiUrl, repo: p.repo, token }).branchProtected(branch);
    },
    testCommand: async (p) => (await loadPolicy(p, readHost(p))).policy.pipeline.testCommand ?? null,
    installCommand: async (p) => (await loadPolicy(p, readHost(p))).policy.pipeline.installCommand ?? null,
    linearStates: async (p, key) => (await new LinearClient({ apiKey: key }).teamStates(p.linear!.team)).map((s) => s.name),
  };
}

/** Local CI runs act in a container: one line per project that has it on. */
async function localCiChecks(cfg: FactoryConfig, exec: Exec): Promise<SetupCheck[]> {
  const projects = cfg.projects.filter((p) => p.pipeline && workflowOf(p).settings.localCi);
  if (!projects.length) return [];
  const ok = await new LocalCi(exec).available();
  return projects.map((p) => ({
    id: 'local-ci',
    project: p.id,
    status: ok ? 'ok' : 'fix',
    line: ok ? `local CI: act runs in a container (built on first use: ${ACT_IMAGE})` : 'local CI is on but Docker is not running: start Docker (act runs in a container)',
    ...(ok ? {} : { fix: { who: 'you' as const } }),
  }));
}

/** Every setup check with the real probes. `full: false` skips the network (GitHub, Linear) for a quick look. */
export async function runSetupChecks(cfg: FactoryConfig, o: { full?: boolean; checkServe?: boolean; port?: number; exec?: Exec } = {}): Promise<SetupReport> {
  const exec = o.exec ?? realExec;
  const machine = realMachineProbe(cfg, { exec, port: o.port });
  if (o.checkServe) machine.serving = await serving(machine.serveUrl);
  const checks = o.full === false
    ? await machineChecks(cfg, process.env, machine)
    : [...(await setupChecks(cfg, process.env, machine, realDoctorProbe(exec), machine.actor)), ...(await localCiChecks(cfg, exec))];
  return report(checks, cfg);
}
