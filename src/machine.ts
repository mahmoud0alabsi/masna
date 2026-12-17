// What this machine can give the factory, and how many workers that suggests.

import os from 'node:os';
import type { Exec } from './agents/runner.ts';
import type { WorkerSettings } from './config.ts';

export interface MachineInfo {
  cpus: number;
  memoryGb: number;
  /** What Docker may use (Docker Desktop runs in a VM with its own limits); null when Docker is not running. */
  docker: { cpus: number; memoryGb: number } | null;
}

/** Above this many quick jobs at once, GitHub's secondary rate limits start to bite. */
export const JOBS_WARN_ABOVE = 8;

export async function machineInfo(exec: Exec): Promise<MachineInfo> {
  const gb = (b: number) => Math.round((b / 1024 ** 3) * 10) / 10;
  let docker: MachineInfo['docker'] = null;
  try {
    const r = await exec('docker', ['info', '--format', '{{.NCPU}} {{.MemTotal}}'], { timeoutMs: 10_000 });
    const [c, m] = r.stdout.trim().split(/\s+/).map(Number);
    if (r.code === 0 && c > 0 && m > 0) docker = { cpus: c, memoryGb: gb(m) };
  } catch {
    // Docker missing
  }
  return { cpus: os.cpus().length, memoryGb: gb(os.totalmem()), docker };
}

/** Suggested counts for this machine, keeping a quarter of Docker's memory free. */
export function suggestWorkers(m: MachineInfo, w: Pick<WorkerSettings, 'containerCpus' | 'containerMemoryGb'>): { jobs: number; agents: number } {
  const room = m.docker ?? { cpus: m.cpus, memoryGb: m.memoryGb / 2 };
  const agents = Math.max(1, Math.min(Math.floor(room.cpus / w.containerCpus), Math.floor((room.memoryGb * 0.75) / w.containerMemoryGb)));
  const jobs = Math.max(2, Math.min(JOBS_WARN_ABOVE, m.cpus));
  return { jobs, agents };
}

/** What could go wrong with these settings on this machine, in words. */
export function workerWarnings(m: MachineInfo, w: WorkerSettings): string[] {
  const out: string[] = [];
  if (w.jobs > JOBS_WARN_ABOVE) out.push(`More than ${JOBS_WARN_ABOVE} jobs at once can trip GitHub's secondary rate limits; GitHub then makes the factory wait.`);
  const room = m.docker;
  if (!room) out.push('Docker is not running, so agents cannot start and the container sizes cannot be checked.');
  else {
    if (w.containerCpus > room.cpus) out.push(`Each agent asks for ${w.containerCpus} CPUs but Docker has ${room.cpus}.`);
    if (w.containerMemoryGb > room.memoryGb) out.push(`Each agent asks for ${w.containerMemoryGb} GB but Docker has ${room.memoryGb} GB.`);
    else if (w.agents * w.containerMemoryGb > room.memoryGb) out.push(`${w.agents} agents × ${w.containerMemoryGb} GB is more than the ${room.memoryGb} GB Docker has; agents may be killed for memory.`);
    if (w.agents * w.containerCpus > room.cpus * 1.5) out.push(`${w.agents} agents × ${w.containerCpus} CPUs is well over Docker's ${room.cpus} CPUs; builds will be slow.`);
  }
  return out;
}
