// The databases and caches a project's tests need: started on a private network for one run, and removed after it.
import crypto from 'node:crypto';
import type { Exec } from './runner.ts';
import { whileRunning } from './running.ts';

export interface Service {
  image: string;
  env: Record<string, string>;
  /** A command run inside the service that succeeds once it takes connections. */
  ready?: string;
}

const WAIT_MS = 90_000;
const PULL_MS = 10 * 60_000;

/**
 * Runs `work` with the services up, each reachable by its name on the network `work` is given.
 * `unavailable` says why a service could not be used; `work` did not run then.
 */
export async function withServices<T>(exec: Exec, services: Record<string, Service>, work: (network: string) => Promise<T>, o: { waitMs?: number; pollMs?: number } = {}): Promise<{ value: T } | { unavailable: string }> {
  const network = `masna-svc-${crypto.randomBytes(6).toString('hex')}`;
  const made = await exec('docker', ['network', 'create', '--label', 'masna.services=1', network], { timeoutMs: 30_000 });
  if (made.code !== 0) return { unavailable: `could not create a network for the test services: ${made.stderr.trim()}` };
  const up: string[] = [];
  // Each counts as a running container until it is removed, so stopping Masna stops it too.
  const start = async (entries: [string, Service][]): Promise<{ value: T } | { unavailable: string }> => {
    const [next, ...rest] = entries;
    if (!next) return { value: await work(network) };
    const [alias, s] = next;
    const name = `${network}-${alias}`;
    return whileRunning(name, async () => {
      up.push(name);
      const ran = await exec('docker', ['run', '-d', '--name', name, '--network', network, '--network-alias', alias, '--memory', '1g', ...Object.keys(s.env).flatMap((k) => ['-e', k]), s.image], { env: s.env, timeoutMs: PULL_MS });
      if (ran.code !== 0) return { unavailable: `service ${alias} did not start: ${ran.stderr.trim().slice(-500)}` };
      if (!(await ready(exec, name, s, o.waitMs ?? WAIT_MS, o.pollMs ?? 1000))) {
        const logs = await exec('docker', ['logs', '--tail', '20', name], { timeoutMs: 15_000 });
        return { unavailable: `service ${alias} was not ready in time:\n${`${logs.stdout}\n${logs.stderr}`.trim().slice(-1000)}` };
      }
      return start(rest);
    });
  };
  try {
    return await start(Object.entries(services));
  } finally {
    for (const name of up.reverse()) await exec('docker', ['rm', '-f', '-v', name], { timeoutMs: 30_000 });
    await exec('docker', ['network', 'rm', network], { timeoutMs: 30_000 });
  }
}

async function ready(exec: Exec, name: string, s: Service, waitMs: number, pollMs: number): Promise<boolean> {
  const until = Date.now() + waitMs;
  do {
    const r = s.ready
      ? await exec('docker', ['exec', name, 'sh', '-c', s.ready], { timeoutMs: 15_000 })
      : await exec('docker', ['inspect', '-f', '{{.State.Running}}', name], { timeoutMs: 15_000 });
    if (r.code === 0 && (s.ready || r.stdout.trim() === 'true')) return true;
    await new Promise((done) => setTimeout(done, pollMs));
  } while (Date.now() < until);
  return false;
}
