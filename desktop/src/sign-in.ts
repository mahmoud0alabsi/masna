// A Masna without a password asks for a sign-in made from the key in its folder. The app reads that
// key itself, so the person never has to.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Same as the engine's signInToken() (src/dashboard-key.ts). */
export function signInToken(key: string, now = Date.now()): string {
  const exp = String(now + 3600_000);
  return `${exp}.${crypto.createHmac('sha256', key).update(`masna-link:${exp}`).digest('base64url')}`;
}

/** The key in a Masna folder, or null when there is none. */
export function readKey(home: string): string | null {
  try {
    return fs.readFileSync(path.join(home, 'dashboard.key'), 'utf8').trim() || null;
  } catch {
    return null;
  }
}

/** The address that signs a window in and then shows `next`. */
export function signInUrl(origin: string, key: string, next = '/'): string {
  return `${origin}/login?token=${signInToken(key)}&next=${encodeURIComponent(next)}`;
}

/** Where a window that was sent to the sign-in page should go instead, or null to leave it there. */
export function signInAgain(url: string, origin: string, key: string | null): string | null {
  let at: URL;
  try {
    at = new URL(url);
  } catch {
    return null;
  }
  // A token that is already there was refused: trying again would go round for ever.
  if (!key || at.origin !== origin || at.pathname !== '/login' || at.searchParams.has('token')) return null;
  return signInUrl(origin, key, at.searchParams.get('next') ?? '/');
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** `fetchFn`, signing in and asking once more when the answer is that nobody is signed in. */
export function signedFetch(fetchFn: Fetch, origin: string, key: () => string | null): Fetch {
  return async (url, init) => {
    const first = await fetchFn(url, init);
    const secret = first.status === 401 && url.startsWith(`${origin}/`) ? key() : null;
    if (!secret) return first;
    const signedIn = await fetchFn(`${origin}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ token: signInToken(secret) }),
      credentials: 'include',
      signal: AbortSignal.timeout(10_000),
    });
    if (!signedIn.ok) return first;
    await first.body?.cancel();
    return fetchFn(url, init);
  };
}
