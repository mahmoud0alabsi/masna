// The Queue page: what the workers run now, what waits, what gave up, and the settings behind them.

import type { Exec } from '../agents/runner.ts';
import { WORKER_DEFAULTS, type WorkerSettings } from '../config.ts';
import type { Job } from '../ledger.ts';
import { machineInfo, suggestWorkers, workerWarnings, type MachineInfo } from '../machine.ts';
import type { FactoryService } from '../service.ts';
import type { QueueCounts, QueueJobView, QueueView } from './types.ts';

const jobView = (j: Job & { lastError?: string | null }, nums: ReadonlyMap<number, number>): QueueJobView => ({
  id: j.id,
  project: j.project,
  kind: j.kind,
  // A task's job holds the task's id; what is shown and linked is its number.
  ref: j.kind === 'task' || j.kind === 'learn' ? (nums.get(j.prNumber) ?? j.prNumber) : j.prNumber,
  reason: j.reason,
  attempts: j.attempts,
  lastError: j.lastError ?? null,
});

/** Errors that differ only in numbers (ids, counts, times) are one cause. */
export function causeOf(error: string | null): string {
  if (!error) return 'No error recorded';
  return error.replace(/\s+/g, ' ').trim().slice(0, 160);
}

let machineCache: { at: number; info: MachineInfo } | null = null;

/** Docker's limits change rarely; asking it on every refresh would be slow. */
export async function cachedMachine(exec: Exec, maxAgeMs = 60_000): Promise<MachineInfo> {
  if (!machineCache || Date.now() - machineCache.at > maxAgeMs) machineCache = { at: Date.now(), info: await machineInfo(exec) };
  return machineCache.info;
}

export async function queueView(service: FactoryService, o: { machine: MachineInfo; now?: Date }): Promise<QueueView> {
  const now = o.now ?? new Date();
  const w: WorkerSettings = service.workers;
  const { ledger } = service;
  const [waiting, failed, stats, runs] = await Promise.all([
    ledger.jobsIn('queued'),
    ledger.jobsIn('failed', 500),
    ledger.jobStats(new Date(now.getTime() - 24 * 3600_000).toISOString()),
    ledger.openAgentRuns(),
  ]);

  const active = [...service.active.values()];
  const nums = new Map(((await service.tasks?.store.list()) ?? []).map((t) => [t.id, t.num]));
  const slots: QueueView['slots'] = [];
  for (const lane of ['jobs', 'agents'] as const) {
    const mine = active.filter((a) => a.lane === lane);
    for (const a of mine) slots.push({ lane, job: { ...jobView(a.job, nums), startedAt: a.startedAt } });
    for (let i = mine.length; i < w[lane]; i++) slots.push({ lane, job: null });
  }

  // An agent run counts as live only while its task's job is running here (a crash leaves runs open).
  const liveTasks = new Set(active.filter((a) => a.job.kind === 'task' || a.job.kind === 'learn').map((a) => a.job.prNumber));
  const agents: QueueView['agents'] = [];
  for (const r of runs.filter((r) => liveTasks.has(r.taskId))) {
    const t = await service.tasks?.store.get(r.taskId);
    agents.push({ runId: r.id, project: t?.project ?? '', taskId: r.taskId, num: t?.num ?? r.taskId, title: t?.title ?? `Task #${t?.num ?? r.taskId}`, role: r.role, runner: r.runner, startedAt: r.startedAt });
  }

  const groups = new Map<string, QueueView['failed'][number]>();
  for (const j of failed) {
    const cause = causeOf(j.lastError);
    const g = groups.get(cause) ?? { cause, jobs: [] };
    g.jobs.push({ ...jobView(j, nums), updatedAt: j.updatedAt });
    groups.set(cause, g);
  }

  return {
    settings: w,
    agentUpdates: service.cfg.agentUpdates !== false,
    defaults: !service.cfg.workers || Object.keys(service.cfg.workers).length === 0,
    machine: o.machine,
    suggested: suggestWorkers(o.machine, w),
    warnings: workerWarnings(o.machine, w),
    slots,
    agents,
    waiting: waiting.map((j) => ({ ...jobView(j, nums), runAfter: j.runAfter })),
    failed: [...groups.values()].sort((a, b) => b.jobs.length - a.jobs.length),
    last24h: stats,
    counts: { running: active.length, waiting: waiting.length, failed: failed.length },
  };
}

/** Checks a settings change from the dashboard; returns the new settings or an error in words. */
export function parseWorkerPatch(cur: WorkerSettings, body: unknown): { next: WorkerSettings } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Send the settings to change.' };
  const next = { ...cur };
  const limits: Record<keyof WorkerSettings, [number, number, boolean]> = {
    jobs: [1, 32, true],
    agents: [1, 16, true],
    containerCpus: [0.5, 64, false],
    containerMemoryGb: [1, 256, false],
  };
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (!(k in limits)) return { error: `Unknown setting ${k}.` };
    const [lo, hi, whole] = limits[k as keyof WorkerSettings];
    const n = Number(v);
    if (!Number.isFinite(n) || n < lo || n > hi || (whole && !Number.isInteger(n))) return { error: `${k} must be ${whole ? 'a whole number' : 'a number'} from ${lo} to ${hi}.` };
    next[k as keyof WorkerSettings] = n;
  }
  return { next };
}

export { WORKER_DEFAULTS };

/** The few numbers every page shows about the queue: what runs now, what waits, what gave up, and the room there is. */
export async function queueCounts(service: FactoryService): Promise<QueueCounts> {
  const c = await service.ledger.jobCounts();
  const lanes = [...service.active.values()].map((a) => a.lane);
  const w = service.workers;
  return {
    jobs: lanes.filter((l) => l === 'jobs').length,
    agents: lanes.filter((l) => l === 'agents').length,
    waiting: c.queued ?? 0,
    failed: c.failed ?? 0,
    capacity: { jobs: w.jobs, agents: w.agents },
  };
}
