// The names Masna uses on disk, in the environment and on GitHub.

import path from 'node:path';

export const HOME_DIR = '.masna';
export const CONFIG_FILE = 'masna.yml';
export const ENV_PREFIX = 'MASNA_';
export const GATE_CHECK = 'masna/gate';
export const BRANCH_PREFIX = 'masna/';
export const PROOF_BRANCH = 'masna/proof';
export const POLICY_PATH = '.masna/policy.yml';
export const LINEAR_LABEL = 'masna';

type Env = Record<string, string | undefined>;

/** The home folder: MASNA_HOME, else ./.masna. */
export function defaultHome(env: Env = process.env, cwd = process.cwd()): string {
  return path.resolve(cwd, env.MASNA_HOME || HOME_DIR);
}

/** The config file in a home. */
export function configFile(home: string): string {
  return path.join(home, CONFIG_FILE);
}
