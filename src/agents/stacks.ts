// The images the coding agents and the repo's own install and test commands run in.
//
// A project picks a predefined stack (node, python, go, …) or names its own base
// image. Either way the factory writes the Dockerfile itself: the base image
// supplies the language toolchain, and the factory adds the same layer on top
// every time (git, the agent CLIs, a writable HOME). Nobody hands the factory a
// finished image, so what runs in the container stays under its control.

import crypto from 'node:crypto';

export const STACK_NAMES = ['node', 'python', 'go', 'java', 'rust', 'dotnet', 'ruby', 'php'] as const;
export type StackName = (typeof STACK_NAMES)[number];

export interface StackDef {
  /** Official image that supplies the toolchain. Must be Debian or Ubuntu based. */
  base: string;
  /** What a person sees in `masna agent stacks` and doctor. */
  tools: string;
  /** Extra apt packages this stack needs. */
  apt?: string[];
  /** Dockerfile lines run after the factory layer, as root. */
  extra?: string[];
}

// The container runs as the host user with HOME=/tmp/home, so each stack makes
// its package locations writable or points them into HOME.
export const STACKS: Record<StackName, StackDef> = {
  node: { base: 'node:24-bookworm-slim', tools: 'Node.js 24 LTS, npm, corepack (pnpm, yarn)', extra: ['RUN corepack enable'] },
  python: {
    base: 'python:3.13-slim-bookworm',
    tools: 'Python 3.13, pip, uv, poetry',
    extra: ['RUN pip install --no-cache-dir uv poetry && chmod -R a+rwX /usr/local/lib/python3.13/site-packages /usr/local/bin'],
  },
  go: { base: 'golang:1.25-bookworm', tools: 'Go 1.25' },
  java: { base: 'maven:3.9-eclipse-temurin-21', tools: 'JDK 21 (Temurin), Maven 3.9; Gradle through the repo\'s ./gradlew', extra: ['ENV MAVEN_CONFIG=/tmp/home/.m2'] },
  rust: { base: 'rust:1-slim-bookworm', tools: 'Rust stable, cargo', extra: ['ENV CARGO_HOME=/tmp/home/.cargo'] },
  dotnet: { base: 'mcr.microsoft.com/dotnet/sdk:10.0', tools: '.NET 10 SDK', extra: ['ENV DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1'] },
  ruby: { base: 'ruby:3.4-slim-bookworm', tools: 'Ruby 3.4, Bundler', extra: ['RUN chmod -R a+rwX /usr/local/bundle'] },
  php: { base: 'php:8.4-cli-bookworm', tools: 'PHP 8.4, Composer 2', apt: ['unzip'], extra: ['COPY --from=composer:2 /usr/bin/composer /usr/local/bin/composer'] },
};

export const DEFAULT_STACK: StackName = 'node';

/** OpenCode releases every few days, so the image names one that was tried. */
const OPENCODE_PACKAGE = '@opencode/cli@2.6.7';

/**
 * The oldest Claude Code that runs every model in MODEL_CHOICES. Raise it when a new model needs a newer one:
 * the Dockerfile changes, so the image gets a new tag and `build-image` cannot reuse the old cached install.
 */
const CLAUDE_CODE_PACKAGE = '@anthropic-ai/claude-code@>=2.1.354';

/** Where the agent CLIs come from. Node is copied into /opt/sf so any base can run them. */
const TOOLS_IMAGE = 'node:24-bookworm-slim';
const BASE_APT = ['git', 'ca-certificates', 'make', 'g++', 'python3'];
const IMAGE_REPO = 'masna-agent';

export function isStack(s: unknown): s is StackName {
  return typeof s === 'string' && (STACK_NAMES as readonly string[]).includes(s);
}

/**
 * Why a custom base image cannot be used, or null when it can. A base must be a
 * plain image reference (it goes on a FROM line) pinned to a tag or a digest:
 * an untagged or :latest image could change under the factory between builds.
 */
export function baseImageProblem(ref: string): string | null {
  if (!/^[A-Za-z0-9][A-Za-z0-9._\/:@-]{0,254}$/.test(ref)) return `"${ref}" is not a valid image reference`;
  const at = ref.indexOf('@');
  if (at >= 0) return /@sha256:[a-f0-9]{64}$/.test(ref) && ref.indexOf('@') === ref.lastIndexOf('@') ? null : `"${ref}": a digest must be @sha256: and 64 hex characters`;
  const name = ref.slice(ref.lastIndexOf('/') + 1);
  const tag = name.includes(':') ? name.slice(name.indexOf(':') + 1) : '';
  if (!tag) return `"${ref}" has no tag: pin it, for example ${ref}:1.2 or ${ref}@sha256:…`;
  if (tag === 'latest') return `"${ref}" uses :latest, which can change between builds: pin a version tag or a digest`;
  return null;
}

export interface ImageSource {
  stack?: StackName;
  baseImage?: string;
}

/** The Dockerfile the factory builds for this stack or base image. */
export function agentDockerfile(src: ImageSource): string {
  const def = src.baseImage ? null : STACKS[src.stack ?? DEFAULT_STACK];
  const base = src.baseImage ?? def!.base;
  if (src.baseImage) {
    const problem = baseImageProblem(src.baseImage);
    if (problem) throw new Error(problem);
  }
  const apt = [...BASE_APT, ...(def?.apt ?? [])].join(' ');
  return [
    '# Written by Masna: change agent.stack or agent.base_image in masna.yml, not this file.',
    `FROM ${TOOLS_IMAGE} AS factory-tools`,
    'RUN mkdir -p /opt/sf/bin /opt/sf/lib/node_modules \\',
    ' && cp /usr/local/bin/node /opt/sf/bin/node \\',
    ' && cp -r /usr/local/lib/node_modules/npm /opt/sf/lib/node_modules/npm \\',
    ' && ln -s ../lib/node_modules/npm/bin/npm-cli.js /opt/sf/bin/npm \\',
    ' && ln -s ../lib/node_modules/npm/bin/npx-cli.js /opt/sf/bin/npx \\',
    ' && PATH=/opt/sf/bin:$PATH npm install -g --prefix /opt/sf \'' + CLAUDE_CODE_PACKAGE + '\' @openai/codex ' + OPENCODE_PACKAGE + ' \\',
    // npm fetches every Linux build of OpenCode (about 260 MB each); its install script has already copied the right one.
    ' && rm -rf /opt/sf/lib/node_modules/@opencode/cli/node_modules/@opencode/cli-* /opt/sf/lib/node_modules/@opencode/cli-* \\',
    ' && PATH=/opt/sf/bin:$PATH opencode --version \\',
    ' && npm cache clean --force',
    '',
    `FROM ${base}`,
    'USER root',
    'RUN if ! command -v apt-get >/dev/null 2>&1; then echo "masna: the base image must be Debian or Ubuntu based (apt-get not found)" >&2; exit 1; fi \\',
    ` && apt-get update && apt-get install -y --no-install-recommends ${apt} \\`,
    ' && rm -rf /var/lib/apt/lists/*',
    'COPY --from=factory-tools /opt/sf /opt/sf',
    // Appended, so a base that has its own Node (the node stack) keeps it for the repo's commands.
    'ENV PATH="$PATH:/opt/sf/bin"',
    ...(def?.extra ?? []),
    // The factory runs the container as the host user's uid with HOME=/tmp/home.
    'RUN mkdir -p /tmp/home && chmod 1777 /tmp/home && git config --system --add safe.directory \'*\'',
    'WORKDIR /work',
    // The factory names every command it runs; a base image's entrypoint script (some write to /root) stays out of the way.
    'ENTRYPOINT []',
    '',
  ].join('\n');
}

/** The tag for a built image: a new Dockerfile (new base, new factory layer) gets a new tag, so doctor sees it is missing. */
export function agentImageTag(src: ImageSource): string {
  const hash = crypto.createHash('sha256').update(agentDockerfile(src)).digest('hex').slice(0, 12);
  return `${IMAGE_REPO}:${src.baseImage ? 'custom' : (src.stack ?? DEFAULT_STACK)}-${hash}`;
}

/** One line for doctor and the CLI. */
export function describeSource(src: ImageSource): string {
  if (src.baseImage) return `custom base ${src.baseImage}`;
  const s = src.stack ?? DEFAULT_STACK;
  return `${s} stack (${STACKS[s].tools})`;
}
