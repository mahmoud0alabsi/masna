// The settings form must open whichever place a project takes its tasks from: Linear, a GitHub
// board, or neither. Node does not read .tsx, so the components are compiled, with the compiler Next
// builds them with, as they are imported.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const swc = createRequire(import.meta.url)('next/dist/build/swc');
const compiler = await swc.loadBindings();

registerHooks({
  resolve(specifier, context, next) {
    const from = context.parentURL;
    if (from && !from.includes('/node_modules/')) {
      // Our own files are named without an extension, from here or from the `@/` alias.
      const own = specifier.startsWith('@/') ? new URL(`../${specifier.slice(2)}`, import.meta.url).href : specifier.startsWith('.') ? new URL(specifier, from).href : null;
      if (own && !/\.tsx?$/.test(own)) {
        const found = ['.tsx', '.ts'].map((ext) => own + ext).find((url) => existsSync(new URL(url)));
        if (found) return next(found, context);
      }
      // Packages such as next/link name a file without its extension.
      if (specifier.startsWith('next/') && !specifier.endsWith('.js')) return next(`${specifier}.js`, context);
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const file = fileURLToPath(url);
    const source = compiler.transformSync(readFileSync(file, 'utf8'), {
      filename: file,
      jsc: { parser: { syntax: 'typescript', tsx: true }, transform: { react: { runtime: 'automatic' } }, target: 'es2022' },
    }).code;
    return { format: 'module', source, shortCircuit: true };
  },
});

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { ProjectConfig } = await import('../components/ProjectConfig.tsx');

const config = {
  mode: 'enforce', advisoryChannel: 'comment', pipeline: true, linear: null, board: null, installBeforePlan: false, baseBranch: null,
  githubLogin: null, prs: null, tasksAtOnce: 1, deleteBranch: false, allowUnprotectedBranch: false,
  agent: { runner: 'claude-code', reviewer: 'claude-code', stack: 'node', baseImage: null, handSetImage: null, timeoutMinutes: null },
  workflow: { preset: 'careful', customized: [], settings: {} },
  enforce: { identity: 'app', tokenEnv: null, style: 'gate', mergeMethod: 'squash', ciChecks: ['check'], revert: 'auto', revertWatchHours: null },
};
const linear = { team: 'ENG', label: 'masna', project: null, apiKeyEnv: 'LINEAR_API_KEY', issues: 'mine', restartReopened: false, subIssues: false, states: {} };
const board = { url: 'https://github.com/users/sam/projects/1', tokenEnv: 'MASNA_BOARD_TOKEN', restartReopened: false };

const render = (patch: object, key = true): string => {
  const data = { project: 'app', linearKey: { env: 'LINEAR_API_KEY', set: key }, config: { ...config, ...patch }, pending: [], defaults: {}, stacks: [], prScope: { scope: 'all', login: null, bot: null } };
  return renderToString(createElement(ProjectConfig, { data: data as never, csrf: null, editable: true, onSaved: async () => {}, slots: {} }));
};

const CARD = /finished card is moved back/;
const ISSUE = /finished task’s issue is moved back/;

test('settings open for a Linear project, without the board’s choices', () => {
  const html = render({ linear });
  assert.match(html, ISSUE);
  assert.doesNotMatch(html, CARD);
});

test('settings open for a GitHub board project, with its restart choice', () => {
  const html = render({ board });
  assert.match(html, CARD);
  assert.doesNotMatch(html, ISSUE);
});

test('settings open for a project with neither', () => {
  const html = render({});
  assert.doesNotMatch(html, CARD);
  assert.doesNotMatch(html, ISSUE);
});

/** The opening tag of the control with this accessible name, or of the checkbox before these words. */
const linearSwitch = (html: string) => html.match(/<button[^>]*aria-label="Use Linear"[^>]*>/)![0];
const checkboxes = (html: string) => html.match(/<input type="checkbox"[^>]*>/g) ?? [];

test('Linear cannot be switched on until its key is added, and the row links to where it is added', () => {
  const html = render({}, false);
  assert.match(linearSwitch(html), /disabled=""/);
  assert.match(html, /no Linear API key yet/);
  assert.match(html, /href="\/settings#credentials"[^>]*>Add it in Sign-in and keys/);
  assert.doesNotMatch(html, /type="password"/);
});

test('with the key added, Linear can be switched on', () => {
  const html = render({});
  assert.doesNotMatch(linearSwitch(html), /disabled=""/);
  assert.doesNotMatch(html, /no Linear API key yet/);
});

test('a Linear project that lost its key can still be switched off, but its choices wait', () => {
  const html = render({ linear }, false);
  assert.doesNotMatch(linearSwitch(html), /disabled=""/);
  assert.match(html, /no Linear API key yet/);
  assert.equal(checkboxes(html).length, 2);
  for (const box of checkboxes(html)) assert.match(box, /disabled=""/);
});
