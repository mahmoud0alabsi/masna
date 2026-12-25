// The containers this engine has running, so that stopping Masna stops them too. A `docker run` started
// from a terminal gets the terminal's Ctrl-C itself; one started by the Mac app or a service does not,
// and its agent would go on working (and costing) with nobody left to read the answer.
import { spawn } from 'node:child_process';

const running = new Set<string>();

/** Counts a container as running until `work` settles. */
export async function whileRunning<T>(name: string, work: () => Promise<T>): Promise<T> {
  running.add(name);
  try {
    return await work();
  } finally {
    running.delete(name);
  }
}

export const runningContainers = (): string[] => [...running];

/**
 * Asks Docker to stop them and returns at once: for the engine's last moment. The request outlives this
 * process, which must exit right after, before it could take a killed step for a failed one.
 */
export function stopContainers(start: typeof spawn = spawn): void {
  if (!running.size) return;
  const child = start('docker', ['kill', ...running], { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
}
