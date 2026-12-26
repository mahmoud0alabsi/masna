// Finds a Masna that already runs (in a terminal, or in Docker), so the app joins it instead of
// starting a second one.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export const DEFAULT_PORT = 4600;

interface Health {
  ok?: boolean;
  app?: string;
  /** homeId() of its Masna folder; engines up to 0.2.0 do not say. */
  home?: string;
  deployment?: string;
  db?: string;
}

/** Same as the engine's homeId() (src/names.ts). */
export function homeId(home: string): string {
  return crypto.createHash('sha256').update(path.resolve(home)).digest('hex').slice(0, 16);
}

export async function askHealth(port: number, fetchFn: typeof fetch = fetch): Promise<Health | null> {
  try {
    const r = await fetchFn(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1500) });
    const h = (await r.json()) as Health;
    // Engines up to 0.2.0 have no `app`, but this same trio.
    return r.ok && h.ok === true && (h.app === 'masna' || (h.app === undefined && Boolean(h.deployment && h.db))) ? h : null;
  } catch {
    return null;
  }
}

/** The port in the engine's serve.json, or null. The caller asks that port whether it still runs. */
function notedPort(home: string): number | null {
  try {
    const port = (JSON.parse(fs.readFileSync(path.join(home, 'serve.json'), 'utf8')) as { port?: unknown }).port;
    return Number.isInteger(port) ? (port as number) : null;
  } catch {
    return null;
  }
}

/**
 * The port of a running Masna to show, or null to start one. One that serves this folder always counts.
 * Until the person picks a folder, so does whatever Masna is on the usual port: that is the one they use.
 */
export async function findEngine(o: { home: string; chosen: boolean; ask?: (port: number) => Promise<Health | null> }): Promise<number | null> {
  const ask = o.ask ?? ((port: number) => askHealth(port));
  const id = homeId(o.home);
  for (const port of new Set([notedPort(o.home), DEFAULT_PORT])) {
    if (port === null) continue;
    const h = await ask(port);
    if (h && (h.home === id || h.home === undefined || (!o.chosen && port === DEFAULT_PORT))) return port;
  }
  return null;
}

/** The first of the wanted ports that is free (the usual one unless told), or any free one when something else has them. */
export async function freePort(...wanted: number[]): Promise<number> {
  const tryPort = (port: number) =>
    new Promise<number | null>((resolve) => {
      const s = net.createServer();
      s.once('error', () => resolve(null));
      s.listen(port, '127.0.0.1', () => {
        const got = (s.address() as net.AddressInfo).port;
        s.close(() => resolve(got));
      });
    });
  for (const port of new Set([...(wanted.length ? wanted : [DEFAULT_PORT]), 0])) {
    const got = await tryPort(port);
    if (got !== null) return got;
  }
  throw new Error('no free port on this computer');
}
