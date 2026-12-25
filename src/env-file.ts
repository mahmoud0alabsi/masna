// Masna's own secrets file: $MASNA_HOME/.env.
//
// One person running the factory puts the keys it needs here (CLAUDE_CODE_OAUTH_TOKEN,
// LINEAR_API_KEY, ...) instead of exporting them in every shell. The file stays on this
// machine, next to masna.yml (which only ever names these variables). A variable that is
// already set in the environment wins over the file.

import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

export const ENV_FILE = '.env';

export function envFilePath(home: string): string {
  return path.join(home, ENV_FILE);
}

/** Reads the file into env (without overriding what is set) and returns the names it set. */
export function loadEnvFile(home: string, env: Record<string, string | undefined> = process.env): { file: string; loaded: string[]; warning?: string } {
  const file = envFilePath(home);
  if (!fs.existsSync(file)) return { file, loaded: [] };
  const vars = parseEnv(fs.readFileSync(file, 'utf8'));
  const loaded: string[] = [];
  for (const [k, v] of Object.entries(vars)) {
    if (env[k] === undefined || env[k] === '') {
      env[k] = v;
      loaded.push(k);
    }
  }
  let warning: string | undefined;
  try {
    // Windows has no such bits: there the person's own folder keeps it private.
    if (process.platform !== 'win32' && (fs.statSync(file).mode & 0o077) !== 0) {
      fs.chmodSync(file, 0o600);
      warning = `${file} was readable by other users; it is now private to you (chmod 600).`;
    }
  } catch {
    // leave it
  }
  return { file, loaded, warning };
}
