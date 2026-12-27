// The sign-in key of a dashboard without a password: a random secret in the Masna home that only its
// owner can read. Being on this computer's network is not enough to use the dashboard; reading this
// file is. Agent, test, screenshot and local CI containers are only given folders under workspaces/,
// never the home itself, so none of them sees it.
//
// A sign-in link carries a token signed with the key, good for an hour, and never the key itself.
// desktop/src/sign-in.ts signs the same way.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const KEY_FILE = 'dashboard.key';
export const LINK_MS = 3600_000;
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;

/** The key in this home, or null when there is none to read. */
export function readDashboardKey(home: string): string | null {
  try {
    const key = fs.readFileSync(path.join(home, KEY_FILE), 'utf8').trim();
    return KEY_RE.test(key) ? key : null;
  } catch {
    return null;
  }
}

/** The key in this home, made on first use. */
export function dashboardKey(home: string): string {
  const file = path.join(home, KEY_FILE);
  fs.mkdirSync(home, { recursive: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    const found = readDashboardKey(home);
    if (found) {
      fs.chmodSync(file, 0o600);
      return found;
    }
    try {
      fs.writeFileSync(file, `${crypto.randomBytes(32).toString('base64url')}\n`, { flag: 'wx', mode: 0o600 });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      // Another process just made it, or the file holds no key: the next look tells which.
      if (!readDashboardKey(home)) fs.rmSync(file, { force: true });
    }
  }
  throw new Error(`cannot make the dashboard's sign-in key at ${file}`);
}

const mac = (key: string, text: string) => crypto.createHmac('sha256', key).update(text).digest('base64url');

/** What a sign-in link carries: when it stops working, and the proof that the key made it. */
export function signInToken(key: string, now = Date.now()): string {
  const exp = String(now + LINK_MS);
  return `${exp}.${mac(key, `masna-link:${exp}`)}`;
}

export function signInTokenOk(key: string, token: string, now = Date.now()): boolean {
  const [exp, given] = token.split('.');
  if (!exp || !given || !(Number(exp) >= now)) return false;
  const good = Buffer.from(mac(key, `masna-link:${exp}`));
  const got = Buffer.from(given);
  return good.length === got.length && crypto.timingSafeEqual(good, got);
}

/** The address that signs a browser in to the dashboard at `base`. */
export const signInLink = (base: string, key: string): string => `${base}/login?token=${signInToken(key)}`;
