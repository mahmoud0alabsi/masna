// The names Masna uses on disk, in the environment and on GitHub.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const HOME_DIR = '.masna';
export const CONFIG_FILE = 'masna.yml';
export const ENV_PREFIX = 'MASNA_';
export const GATE_CHECK = 'masna/gate';
export const BRANCH_PREFIX = 'masna/';
export const PROOF_BRANCH = 'masna/proof';
export const POLICY_PATH = '.masna/policy.yml';
/** The owner's rules for agents, at the repo's root (rules.ts). */
export const RULES_FILE = 'MASNA.md';
/** The branch of the pull request that adds the policy file (setup/policy-pr.ts). */
export const POLICY_BRANCH = 'masna/policy-file';
/** The branches of the pull requests the Rules page saves to (setup/repo-files.ts). */
export const POLICY_EDIT_BRANCH = 'masna/edit-policy';
export const RULES_EDIT_BRANCH = 'masna/edit-rules';
/** The notes agents share between tasks (memory.ts), and the branch of the only pull request that writes them. */
export const MEMORY_FILE = '.masna/memory.md';
export const MEMORY_BRANCH = 'masna/memory';
export const LINEAR_LABEL = 'masna';
/** The env var that holds the token for a GitHub board, unless the project names another. */
export const BOARD_TOKEN_ENV = 'MASNA_BOARD_TOKEN';

type Env = Record<string, string | undefined>;

/**
 * The home folder: MASNA_HOME; else ./.masna when the current folder already has one (a clone set up
 * before Masna moved home); else ~/.masna, so an installed `masna` finds the same home from anywhere.
 */
export function defaultHome(
  env: Env = process.env,
  cwd = process.cwd(),
  o: { homedir?: string; exists?: (p: string) => boolean } = {},
): string {
  if (env.MASNA_HOME) return path.resolve(cwd, env.MASNA_HOME);
  const local = path.resolve(cwd, HOME_DIR);
  if ((o.exists ?? fs.existsSync)(local)) return local;
  return path.join(o.homedir ?? os.homedir(), HOME_DIR);
}

/** The config file in a home. */
export function configFile(home: string): string {
  return path.join(home, CONFIG_FILE);
}

/** Which home an engine serves, for /healthz: enough to compare two, without giving the path away. */
export function homeId(home: string): string {
  return crypto.createHash('sha256').update(path.resolve(home)).digest('hex').slice(0, 16);
}
