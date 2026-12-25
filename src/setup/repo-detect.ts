// Reads a project's repo (its root files) to suggest a stack and the pipeline's install and test
// commands. Used by `masna setup` and `masna policy suggest`; only a suggestion, which you check
// before committing it to the repo.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { StackName } from '../agents/stacks.ts';

/** Reads a file at the repo's root; null when it does not exist. */
export type ReadRoot = (file: string) => Promise<string | null>;

export interface RepoGuess {
  stack: StackName;
  install: string | null;
  test: string | null;
  /** The files the guess came from, to show with it. */
  evidence: string[];
}

async function first(read: ReadRoot, files: string[]): Promise<{ file: string; text: string } | null> {
  for (const file of files) {
    const text = await read(file);
    if (text !== null) return { file, text };
  }
  return null;
}

function nodeTest(pkg: string | null, runner: string): string | null {
  if (!pkg) return null;
  try {
    const scripts = (JSON.parse(pkg) as { scripts?: Record<string, string> }).scripts ?? {};
    if (!scripts.test || /no test specified/.test(scripts.test)) return null;
    return runner === 'npm' ? 'npm test' : `${runner} test`;
  } catch {
    return null;
  }
}

/** Other languages first: many Python, Ruby or PHP apps also have a package.json for their front end. */
export async function guessRepo(read: ReadRoot): Promise<RepoGuess | null> {
  const has = async (f: string) => (await read(f)) !== null;

  if (await has('go.mod')) return { stack: 'go', install: 'go mod download', test: 'go test ./...', evidence: ['go.mod'] };
  if (await has('Cargo.toml')) return { stack: 'rust', install: 'cargo fetch', test: 'cargo test', evidence: ['Cargo.toml'] };
  if (await has('pom.xml')) return { stack: 'java', install: 'mvn -B -q dependency:go-offline', test: 'mvn -B test', evidence: ['pom.xml'] };
  const gradle = await first(read, ['build.gradle.kts', 'build.gradle']);
  if (gradle) return { stack: 'java', install: './gradlew dependencies', test: './gradlew test', evidence: [gradle.file] };

  const py = await first(read, ['pyproject.toml', 'requirements.txt', 'setup.py']);
  if (py) {
    if (await has('uv.lock')) return { stack: 'python', install: 'uv sync', test: 'uv run pytest', evidence: [py.file, 'uv.lock'] };
    if (await has('poetry.lock')) return { stack: 'python', install: 'poetry install', test: 'poetry run pytest', evidence: [py.file, 'poetry.lock'] };
    if (py.file === 'requirements.txt') return { stack: 'python', install: 'pip install -r requirements.txt', test: 'pytest', evidence: [py.file] };
    return { stack: 'python', install: 'pip install -e .', test: 'pytest', evidence: [py.file] };
  }
  if (await has('Gemfile')) return { stack: 'ruby', install: 'bundle install', test: 'bundle exec rake test', evidence: ['Gemfile'] };
  if (await has('composer.json')) return { stack: 'php', install: 'composer install', test: 'vendor/bin/phpunit', evidence: ['composer.json'] };
  const dotnet = await first(read, ['global.json', 'Directory.Build.props']);
  if (dotnet) return { stack: 'dotnet', install: 'dotnet restore', test: 'dotnet test', evidence: [dotnet.file] };

  const pkg = await read('package.json');
  if (pkg !== null) {
    const lock = await first(read, ['pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'package-lock.json']);
    const [runner, install] = !lock ? ['npm', 'npm install']
      : lock.file === 'pnpm-lock.yaml' ? ['pnpm', 'pnpm install --frozen-lockfile']
      : lock.file === 'yarn.lock' ? ['yarn', 'yarn install --immutable']
      : lock.file === 'bun.lockb' ? ['npm', 'npm install']
      : ['npm', 'npm ci'];
    return { stack: 'node', install, test: nodeTest(pkg, runner), evidence: ['package.json', ...(lock ? [lock.file] : [])] };
  }
  return null;
}

const EXAMPLE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'examples', 'policy.yml');

/** Text as a double-quoted YAML value: JSON's quoting is YAML's too. */
export const yamlQuote = (s: string): string => JSON.stringify(s);

const PIPELINE_COMMENT = '# What every task runs in its fresh checkout before the reviewer looks at the change.';

/** The policy's pipeline block for these commands; without an install command, only the test command. */
export function pipelineBlock(c: { install: string; test: string }): string {
  return [PIPELINE_COMMENT, 'pipeline:', ...(c.install ? [`  install_command: ${yamlQuote(c.install)}`] : []), `  test_command: ${yamlQuote(c.test)}`, ''].join('\n');
}

const example = (file = EXAMPLE) => fs.readFileSync(file, 'utf8').replace(/\s*$/, '\n');

/** A starter .masna/policy.yml: the example policy with a pipeline block for this repo. */
export function suggestPolicy(guess: RepoGuess | null, file = EXAMPLE): string {
  const block = [
    '',
    PIPELINE_COMMENT,
    guess ? `# Guessed from ${guess.evidence.join(', ')}: check these before you commit the file.` : '# Fill these in: Masna could not tell how this repo installs and tests.',
    'pipeline:',
    `  install_command: ${guess?.install ? yamlQuote(guess.install) : '"" # e.g. npm ci'}`,
    `  test_command: ${guess?.test ? yamlQuote(guess.test) : '"" # e.g. npm test'}`,
    '',
  ];
  return example(file) + block.join('\n');
}

/** The whole policy file for a repo that has none, with commands a person confirmed. */
export function starterPolicy(c: { install: string; test: string }): string {
  // The example's own heading talks to someone copying it by hand.
  const rules = example().replace(/^(#.*\n)+/, '');
  return `# Masna's policy for this repo: how risky each kind of change is, and how to install and test it.
# Masna reads it from the default branch only, and changes to it always need a person.
${rules}
${pipelineBlock(c)}`;
}
