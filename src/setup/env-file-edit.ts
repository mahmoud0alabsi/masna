// `masna env set|unset|list`: edits $MASNA_HOME/.env without the value ever being shown.
//
// set replaces the variable's line where it is (or the commented-out line that names it), else
// appends it, so running it twice never leaves two lines. The file is written to a temporary file
// and renamed, and is only readable by you (chmod 600).

import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { envFilePath } from '../env-file.ts';
import { ENV_PREFIX } from '../names.ts';

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function validName(name: string): boolean {
  return NAME.test(name);
}

/**
 * Whether a name reads like a key someone else gave the person. Projects may name any env var for
 * their tokens, so being listed is not enough: PATH, NODE_OPTIONS or a MASNA_ switch must never be
 * set from a web page, whatever masna.yml says.
 */
export function isKeyName(name: string): boolean {
  if (!/^[A-Z][A-Z0-9_]{2,99}$/.test(name)) return false;
  if (name.startsWith(ENV_PREFIX)) return name === 'MASNA_ANTHROPIC_API_KEY' || name.endsWith('_TOKEN');
  if (/^(NODE|NPM|LD|DYLD|GIT|DOCKER|SSH|SSL|ELECTRON)_/.test(name)) return false;
  return /(^|_)(TOKEN|KEY|PAT|SECRET)(_|$)/.test(name);
}

/** The value as one .env line's right-hand side, quoted when it needs to be. */
export function quoteValue(value: string): string {
  if (/[\r\n]/.test(value)) throw new Error('the value has a line break; .env values must be one line');
  if (/^[A-Za-z0-9_\-./:+=@,%~^]*$/.test(value)) return value;
  if (!value.includes("'")) return `'${value}'`;
  if (!value.includes('"') && !value.includes('\\')) return `"${value}"`;
  throw new Error('the value has both kinds of quote; edit .masna/.env by hand');
}

const lineFor = (name: string) => new RegExp(`^\\s*(export\\s+)?${name}\\s*=`);
const commentFor = (name: string) => new RegExp(`^\\s*#+\\s*(export\\s+)?${name}\\s*=`);

/** The new text of .env with name set to value. Comments and other lines stay as they were. */
export function setInText(text: string, name: string, value: string): string {
  if (!validName(name)) throw new Error(`"${name}" is not a valid variable name`);
  const line = `${name}=${quoteValue(value)}`;
  const lines = text === '' ? [] : text.replace(/\r?\n$/, '').split(/\r?\n/);
  const active = lines.findIndex((l) => lineFor(name).test(l));
  if (active >= 0) {
    lines[active] = line;
    // Drop later duplicate lines: two lines for one name only confuse whoever reads the file next.
    for (let i = lines.length - 1; i > active; i--) if (lineFor(name).test(lines[i])) lines.splice(i, 1);
  } else {
    const commented = lines.findIndex((l) => commentFor(name).test(l));
    if (commented >= 0) lines.splice(commented + 1, 0, line);
    else lines.push(line);
  }
  const out = `${lines.join('\n')}\n`;
  if (parseEnv(out)[name] !== value) throw new Error('the value would not read back the same; edit .masna/.env by hand');
  return out;
}

export function unsetInText(text: string, name: string): string {
  const lines = text.replace(/\r?\n$/, '').split(/\r?\n/).filter((l) => !lineFor(name).test(l));
  return lines.length && !(lines.length === 1 && lines[0] === '') ? `${lines.join('\n')}\n` : '';
}

function write(home: string, text: string): string {
  const file = envFilePath(home);
  fs.mkdirSync(home, { recursive: true });
  const tmp = path.join(home, `.env.${process.pid}.tmp`);
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
  fs.chmodSync(file, 0o600);
  return file;
}

function read(home: string): string {
  try {
    return fs.readFileSync(envFilePath(home), 'utf8');
  } catch {
    return '';
  }
}

export function setEnvVar(home: string, name: string, value: string): string {
  if (!value) throw new Error('empty value: nothing was written');
  return write(home, setInText(read(home), name, value));
}

export function unsetEnvVar(home: string, name: string): boolean {
  const text = read(home);
  const next = unsetInText(text, name);
  if (next === text) return false;
  write(home, next);
  return true;
}

/** Names set in .env, never values. */
export function envNames(home: string): string[] {
  return Object.keys(parseEnv(read(home)));
}

/**
 * Reads a secret without echoing it: from the terminal with echo off, or from stdin when piped
 * (`pbpaste | masna env set NAME`). Resolves to '' when nothing was typed.
 */
export function readSecret(prompt: string, input: NodeJS.ReadStream = process.stdin, output: NodeJS.WriteStream = process.stderr): Promise<string> {
  if (!input.isTTY) {
    return new Promise((resolve, reject) => {
      let data = '';
      input.setEncoding('utf8');
      input.on('data', (d) => (data += d));
      input.on('end', () => resolve(data.replace(/\r?\n$/, '').trim()));
      input.on('error', reject);
    });
  }
  return new Promise((resolve) => {
    output.write(prompt);
    let value = '';
    input.setRawMode(true);
    input.resume();
    input.setEncoding('utf8');
    const done = (v: string) => {
      input.setRawMode(false);
      input.pause();
      input.off('data', onData);
      output.write('\n');
      resolve(v.trim());
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done(value);
        if (ch === '\u0003') {
          done('');
          process.exit(130);
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else if (ch >= ' ') value += ch;
      }
    };
    input.on('data', onData);
  });
}
