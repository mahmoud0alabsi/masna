// The containers this engine has running, so that stopping Masna stops them too. A `docker run` started
// from a terminal gets the terminal's Ctrl-C itself; one started by the Mac app or a service does not,
// and its agent would go on working (and costing) with nobody left to read the answer.
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn } from 'node:child_process';

/** Each running container, with the task it works for when there is one. */
const running = new Map<string, number | undefined>();
const task = new AsyncLocalStorage<number>();

/** The containers started inside `work` belong to this task, so Cancel can stop them. */
export const forTask = <T>(taskId: number, work: () => Promise<T>): Promise<T> => task.run(taskId, work);

/** Counts a container as running until `work` settles. */
export async function whileRunning<T>(name: string, work: () => Promise<T>): Promise<T> {
  running.set(name, task.getStore());
  try {
    return await work();
  } finally {
    running.delete(name);
  }
}

export const runningContainers = (): string[] => [...running.keys()];

/**
 * Asks Docker to stop them and returns at once: for the engine's last moment. The request outlives this
 * process, which must exit right after, before it could take a killed step for a failed one.
 */
export function stopContainers(start: typeof spawn = spawn): void {
  kill([...running.keys()], start);
}

/** The same for one task's containers: a cancelled task stops costing at once. */
export function stopTaskContainers(taskId: number, start: typeof spawn = spawn): void {
  kill([...running].filter(([, t]) => t === taskId).map(([name]) => name), start);
}

function kill(names: string[], start: typeof spawn): void {
  if (!names.length) return;
  const child = start('docker', ['kill', ...names], { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
}
