// `masna agent login`: signs the agents in to Claude without Claude Code on this machine. It runs
// `claude setup-token` in the agents' own image (which already has Claude Code), lets the person
// finish the sign-in in their browser, and saves the long-lived token it prints in $MASNA_HOME/.env.
// Works the same from a clone and from Masna's Docker image.

import { spawn } from 'node:child_process';
import { agentSettings, type FactoryConfig } from '../config.ts';
import { agentImageTag, DEFAULT_STACK } from './stacks.ts';

export const TOKEN_NAME = 'CLAUDE_CODE_OAUTH_TOKEN';

/** The image to sign in from (every agent image has Claude Code): the first pipeline project's, else the default stack's. */
export function loginImage(cfg: FactoryConfig): string {
  const p = cfg.projects.find((x) => x.pipeline);
  return p ? agentSettings(p).image : agentImageTag({ stack: DEFAULT_STACK });
}

/** The `docker run` arguments: interactive, as this user, with nothing of the host mounted. */
export function loginArgs(image: string, uid: string): string[] {
  return ['run', '--rm', '-it', '--user', uid, '-e', 'HOME=/tmp/home', image, 'claude', 'setup-token'];
}

/** The user a container runs as: this one, so nothing in it runs as root. */
export const hostUser = (): string => (typeof process.getuid === 'function' ? `${process.getuid()}:${process.getgid!()}` : '1000:1000');

// eslint-disable-next-line no-control-regex
export const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07]*(\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

/** The token in what `claude setup-token` printed, or null. Survives colours and the line wrapping a terminal adds. */
export function findToken(output: string): string | null {
  const plain = output.replace(ANSI, '');
  // Claude Code ends its lines with \r\n and the terminal adds one more \r.
  const at = plain.lastIndexOf('sk-ant-oat');
  if (at < 0) return null;
  // A wrapped token goes on at the start of the next line, which then holds nothing else.
  const [first, ...rest] = plain.slice(at).split(/\r*\n/);
  let token = first.match(/^[A-Za-z0-9_-]+/)![0];
  if (token.length === first.length) {
    for (const line of rest) {
      if (!/^[A-Za-z0-9_-]+$/.test(line)) break;
      token += line;
    }
  }
  return token.length >= 40 ? token : null;
}

/** Runs the sign-in on this terminal and returns everything it printed. */
export function runLogin(image: string): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const child = spawn('docker', loginArgs(image, hostUser()), { stdio: ['inherit', 'pipe', 'inherit'] });
    let output = '';
    child.stdout.on('data', (d) => {
      process.stdout.write(d);
      if (output.length < 1024 * 1024) output += String(d);
    });
    child.on('error', (e) => resolve({ code: 127, output: output + e.message }));
    child.on('close', (code) => resolve({ code: code ?? 1, output }));
  });
}
