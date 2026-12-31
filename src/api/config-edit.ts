// Editing a project's masna.yml entry from the dashboard (individual deployments).
//
// Only the fields listed here can change, each checked on its own and then the whole
// project through validateProject, the same check `masna project set` and loading
// masna.yml use. Token fields are env var names, never values. The repo policy is
// not here: it changes through a reviewed PR to the policy file (.masna/policy.yml).

import { BOARD_TOKEN_ENV, LINEAR_LABEL } from '../names.ts';
import { isStack, STACK_NAMES } from '../agents/stacks.ts';
import { AGENT_KINDS } from '../agents/kinds.ts';
import { DEFAULT_BOARD_STATES, DEFAULT_LINEAR_STATES, withLinearStates, validateProject, workflowOf, type AgentKind, type ProjectConfig, TASKS_AT_ONCE_MAX } from '../config.ts';
import { checkSetting, PRESETS, SETTING_KEYS, tidyOverrides, WorkflowError, type PresetName, type WorkflowSettings } from '../workflow/workflow.ts';

export interface EditableConfig {
  mode: ProjectConfig['mode'];
  advisoryChannel: ProjectConfig['advisoryChannel'];
  tokenEnv: string;
  writeTokenEnv: string | null;
  pipeline: boolean;
  /** How many of the project's tasks may build at once. */
  tasksAtOnce: number;
  baseBranch: string | null;
  installBeforePlan: boolean;
  pushTokenEnv: string | null;
  allowUnprotectedBranch: boolean;
  /** Whose PRs the factory works on; null = the deployment's default (individual: mine, team: all). */
  prs: 'mine' | 'all' | null;
  /** Delete a PR's branch after it merges (each PR can override it). */
  deleteBranch: boolean;
  /** Your username on this repository; null: the factory's (github_login, or the App's owner). */
  githubLogin: string | null;
  agent: { stack: string | null; baseImage: string | null; runner: AgentKind; reviewer: AgentKind; credentialEnv: string | null; timeoutMinutes: number | null; handSetImage: string | null };
  enforce: { identity: 'app' | 'token'; tokenEnv: string | null; style: 'gate' | 'reviews' | null; mergeMethod: 'squash' | 'merge' | 'rebase' | null; ciChecks: string[]; revert: 'auto' | 'ask' | 'off' | null; revertWatchHours: number | null };
  linear: { team: string; label: string; project: string | null; apiKeyEnv: string; issues: 'mine' | 'all'; restartReopened: boolean; subIssues: boolean; states: Record<TaskState, string> } | null;
  board: { url: string; tokenEnv: string; restartReopened: boolean } | null;
  /** The project's workflow: its preset, the settings in effect, and which of them differ from the preset. */
  workflow: { preset: PresetName; settings: WorkflowSettings; customized: (keyof WorkflowSettings)[]; hash: string };
}

/** What the settings form starts from. */
export function editableOf(p: ProjectConfig): EditableConfig {
  return {
    mode: p.mode,
    advisoryChannel: p.advisoryChannel,
    tokenEnv: p.tokenEnv,
    writeTokenEnv: p.writeTokenEnv ?? null,
    pipeline: Boolean(p.pipeline),
    tasksAtOnce: p.tasksAtOnce ?? 1,
    baseBranch: p.baseBranch ?? null,
    installBeforePlan: Boolean(p.installBeforePlan),
    pushTokenEnv: p.pushTokenEnv ?? null,
    allowUnprotectedBranch: Boolean(p.allowUnprotectedBranch),
    prs: p.prs ?? null,
    deleteBranch: Boolean(p.deleteBranch),
    githubLogin: p.githubLogin ?? null,
    agent: {
      stack: p.agent?.baseImage ? null : (p.agent?.stack ?? null),
      baseImage: p.agent?.baseImage ?? null,
      runner: p.agent?.runner ?? 'claude-code',
      reviewer: p.agent?.reviewer ?? 'claude-code',
      credentialEnv: p.agent?.credentialEnv ?? null,
      timeoutMinutes: p.agent?.timeoutMinutes ?? null,
      handSetImage: p.agent?.image ?? null,
    },
    enforce: {
      identity: p.enforce?.identity ?? 'app',
      tokenEnv: p.enforce?.tokenEnv ?? null,
      style: p.enforce?.style ?? null,
      mergeMethod: p.enforce?.mergeMethod ?? null,
      ciChecks: p.enforce?.ciChecks ?? [],
      revert: p.enforce?.revert ?? null,
      revertWatchHours: p.enforce?.revertWatchHours ?? null,
    },
    linear: p.linear ? { team: p.linear.team, label: p.linear.label, project: p.linear.project ?? null, apiKeyEnv: p.linear.apiKeyEnv, issues: p.linear.issues ?? 'mine', restartReopened: Boolean(p.linear.restartReopened), subIssues: Boolean(p.linear.subIssues), states: { ...p.linear.states } } : null,
    board: p.board ? { url: p.board.url, tokenEnv: p.board.tokenEnv, restartReopened: Boolean(p.board.restartReopened) } : null,
    workflow: workflowOf(p),
  };
}

import type { TaskState } from '../tasks/types.ts';

const ENV_RE = /^[A-Z_][A-Z0-9_]*$/;

class Refused extends Error {}

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], what: string): T => {
  if (typeof v !== 'string' || !allowed.includes(v as T)) throw new Refused(`${what} must be one of ${allowed.join(', ')}`);
  return v as T;
};
const bool = (v: unknown, what: string): boolean => {
  if (typeof v !== 'boolean') throw new Refused(`${what} must be true or false`);
  return v;
};
const envName = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !ENV_RE.test(v)) throw new Refused(`${what} must be an env var name like MY_TOKEN (the name, never the token)`);
  return v;
};
const optEnv = (v: unknown, what: string): string | undefined => (v === null || v === '' ? undefined : envName(v, what));
const text = (v: unknown, what: string, max = 100): string => {
  if (typeof v !== 'string' || !v.trim() || v.length > max || /[\r\n]/.test(v)) throw new Refused(`${what} must be a short line of text`);
  return v.trim();
};
const posNumber = (v: unknown, what: string, max: number): number | undefined => {
  if (v === null || v === '') return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > max) throw new Refused(`${what} must be a number from 1 to ${max}`);
  return v;
};

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

function linearStates(prev: Record<TaskState, string>, changes: unknown): Record<TaskState, string> {
  if (changes === undefined) return prev;
  if (!isObj(changes)) throw new Refused('Linear statuses must be an object');
  try {
    return withLinearStates(prev, changes);
  } catch (e) {
    throw new Refused((e as Error).message);
  }
}

/**
 * The project after the patch, and the names of the fields that changed. Unknown fields are
 * refused rather than ignored, so a typo never looks like a saved change.
 */
export function applyConfigPatch(p: ProjectConfig, patch: unknown): { next: ProjectConfig; changed: string[] } | { error: string } {
  try {
    if (!isObj(patch)) throw new Refused('send the changed settings as an object');
    const next: ProjectConfig = structuredClone(p);
    const changed: string[] = [];
    const known = new Set(['mode', 'advisoryChannel', 'tokenEnv', 'writeTokenEnv', 'pipeline', 'tasksAtOnce', 'baseBranch', 'installBeforePlan', 'pushTokenEnv', 'allowUnprotectedBranch', 'prs', 'deleteBranch', 'githubLogin', 'agent', 'enforce', 'linear', 'board', 'workflow']);
    for (const k of Object.keys(patch)) if (!known.has(k)) throw new Refused(`${k} cannot be changed from the dashboard`);

    if ('mode' in patch) next.mode = oneOf(patch.mode, ['observe', 'advisory', 'enforce'] as const, 'mode');
    if ('advisoryChannel' in patch) next.advisoryChannel = oneOf(patch.advisoryChannel, ['comment', 'check_run'] as const, 'advisory channel');
    if ('tokenEnv' in patch) next.tokenEnv = envName(patch.tokenEnv, 'read token');
    if ('writeTokenEnv' in patch) next.writeTokenEnv = optEnv(patch.writeTokenEnv, 'write token');
    if ('pipeline' in patch) next.pipeline = bool(patch.pipeline, 'pipeline');
    if ('tasksAtOnce' in patch) {
      const n = patch.tasksAtOnce;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > TASKS_AT_ONCE_MAX) throw new Refused(`tasks at once must be a whole number from 1 to ${TASKS_AT_ONCE_MAX}`);
      if (n === 1) delete next.tasksAtOnce;
      else next.tasksAtOnce = n;
    }
    if ('baseBranch' in patch) {
      const b = patch.baseBranch === null ? '' : typeof patch.baseBranch === 'string' ? patch.baseBranch.trim() : null;
      if (b === null) throw new Refused('the base branch must be text');
      if (b) next.baseBranch = b;
      else delete next.baseBranch;
    }
    if ('installBeforePlan' in patch) {
      if (patch.installBeforePlan === true) next.installBeforePlan = true;
      else delete next.installBeforePlan;
    }
    if ('pushTokenEnv' in patch) next.pushTokenEnv = optEnv(patch.pushTokenEnv, 'push token');
    if ('prs' in patch) {
      if (patch.prs === null) delete next.prs;
      else next.prs = oneOf(patch.prs, ['mine', 'all'] as const, 'whose pull requests');
    }
    if ('githubLogin' in patch) {
      const login = patch.githubLogin === null ? '' : typeof patch.githubLogin === 'string' ? patch.githubLogin.trim().replace(/^@/, '') : null;
      if (login === null) throw new Refused('your GitHub username must be text');
      if (login) next.githubLogin = login;
      else delete next.githubLogin;
    }
    if ('deleteBranch' in patch) {
      if (bool(patch.deleteBranch, 'delete branch after merge')) next.deleteBranch = true;
      else delete next.deleteBranch;
    }
    if ('allowUnprotectedBranch' in patch) {
      if (bool(patch.allowUnprotectedBranch, 'allow unprotected branch')) next.allowUnprotectedBranch = true;
      else delete next.allowUnprotectedBranch;
    }

    if ('agent' in patch) {
      const a = patch.agent;
      if (!isObj(a)) throw new Refused('agent must be an object');
      const agent = { ...(next.agent ?? {}) };
      for (const k of Object.keys(a)) if (!['stack', 'baseImage', 'runner', 'reviewer', 'credentialEnv', 'timeoutMinutes'].includes(k)) throw new Refused(`agent.${k} cannot be changed from the dashboard`);
      if ('stack' in a || 'baseImage' in a) {
        const stack = a.stack === null || a.stack === '' ? undefined : a.stack;
        const base = a.baseImage === null || a.baseImage === '' ? undefined : a.baseImage;
        if (stack !== undefined && base !== undefined) throw new Refused('pick a stack or a custom base image, not both');
        if (stack !== undefined && !isStack(stack)) throw new Refused(`stack must be one of ${STACK_NAMES.join(', ')}`);
        if (base !== undefined && typeof base !== 'string') throw new Refused('base image must be text');
        delete agent.stack;
        delete agent.baseImage;
        delete agent.image; // the factory builds the image now
        if (stack !== undefined) agent.stack = stack;
        if (base !== undefined) agent.baseImage = base;
      }
      if ('runner' in a) agent.runner = oneOf(a.runner, AGENT_KINDS, 'agent');
      if ('reviewer' in a) agent.reviewer = oneOf(a.reviewer, AGENT_KINDS, 'reviewer');
      if ('credentialEnv' in a) {
        const v = optEnv(a.credentialEnv, 'agent credential');
        if (v) agent.credentialEnv = v;
        else delete agent.credentialEnv;
      }
      if ('timeoutMinutes' in a) {
        const v = posNumber(a.timeoutMinutes, 'agent timeout (minutes)', 240);
        if (v) agent.timeoutMinutes = v;
        else delete agent.timeoutMinutes;
      }
      if (Object.keys(agent).length) next.agent = agent;
      else delete next.agent;
    }

    if ('enforce' in patch) {
      const e = patch.enforce;
      if (!isObj(e)) throw new Refused('enforce must be an object');
      const enforce = { ...(next.enforce ?? {}) };
      for (const k of Object.keys(e)) if (!['identity', 'tokenEnv', 'style', 'mergeMethod', 'ciChecks', 'revert', 'revertWatchHours'].includes(k)) throw new Refused(`enforce.${k} cannot be changed from the dashboard`);
      if ('identity' in e) {
        // 'app' is the default: the factory's bot (MASNA_APP_ID). A token needs its env var name.
        if (oneOf(e.identity, ['app', 'token'] as const, 'merges as') === 'app') {
          delete enforce.identity;
          delete enforce.tokenEnv;
        } else {
          enforce.identity = 'token';
          enforce.tokenEnv = envName('tokenEnv' in e ? e.tokenEnv : enforce.tokenEnv, 'enforce token');
        }
      } else if ('tokenEnv' in e) throw new Refused('send tokenEnv together with identity');
      if ('style' in e) enforce.style = oneOf(e.style, ['gate', 'reviews'] as const, 'enforce style');
      if ('mergeMethod' in e) enforce.mergeMethod = oneOf(e.mergeMethod, ['squash', 'merge', 'rebase'] as const, 'merge method');
      if ('revert' in e) enforce.revert = oneOf(e.revert, ['auto', 'ask', 'off'] as const, 'revert');
      if ('revertWatchHours' in e) {
        const v = posNumber(e.revertWatchHours, 'watch hours', 168);
        if (v) enforce.revertWatchHours = v;
        else delete enforce.revertWatchHours;
      }
      if ('ciChecks' in e) {
        if (!Array.isArray(e.ciChecks) || e.ciChecks.length > 30) throw new Refused('CI checks must be a list of check names');
        enforce.ciChecks = [...new Set(e.ciChecks.map((c) => text(c, 'a CI check name', 200)))];
      }
      next.enforce = enforce;
    }

    if ('linear' in patch) {
      const l = patch.linear;
      if (l === null) delete next.linear;
      else {
        if (!isObj(l)) throw new Refused('linear must be an object or null');
        for (const k of Object.keys(l)) if (!['team', 'label', 'project', 'apiKeyEnv', 'issues', 'restartReopened', 'subIssues', 'states'].includes(k)) throw new Refused(`linear.${k} cannot be changed from the dashboard`);
        const prev = next.linear;
        const project = 'project' in l ? (l.project === null || l.project === '' ? undefined : text(l.project, 'Linear project')) : prev?.project;
        const issues = 'issues' in l ? oneOf(l.issues, ['mine', 'all'] as const, 'whose issues') : prev?.issues;
        next.linear = {
          ...(issues === 'all' ? { issues } : {}),
          apiKeyEnv: 'apiKeyEnv' in l ? envName(l.apiKeyEnv, 'Linear key') : (prev?.apiKeyEnv ?? 'LINEAR_API_KEY'),
          team: 'team' in l ? text(l.team, 'Linear team', 20) : (prev?.team ?? ''),
          label: 'label' in l ? text(l.label, 'Linear label', 50) : (prev?.label ?? LINEAR_LABEL),
          states: linearStates(prev?.states ?? { ...DEFAULT_LINEAR_STATES }, l.states),
          ...(('restartReopened' in l ? l.restartReopened === true : prev?.restartReopened) ? { restartReopened: true } : {}),
          ...(('subIssues' in l ? l.subIssues === true : prev?.subIssues) ? { subIssues: true } : {}),
          ...(project ? { project } : {}),
        };
      }
    }

    if ('board' in patch) {
      const b = patch.board;
      if (b === null) delete next.board;
      else {
        if (!isObj(b)) throw new Refused('board must be an object or null');
        for (const k of Object.keys(b)) if (!['url', 'tokenEnv', 'restartReopened'].includes(k)) throw new Refused(`board.${k} cannot be changed from the dashboard`);
        const prev = next.board;
        next.board = {
          url: 'url' in b ? text(b.url, 'board address', 300) : (prev?.url ?? ''),
          tokenEnv: 'tokenEnv' in b ? envName(b.tokenEnv, 'board token') : (prev?.tokenEnv ?? BOARD_TOKEN_ENV),
          states: prev?.states ?? { ...DEFAULT_BOARD_STATES },
          ...(('restartReopened' in b ? b.restartReopened === true : prev?.restartReopened) ? { restartReopened: true } : {}),
        };
      }
    }

    if ('workflow' in patch) {
      // { preset?, settings?, reset? }: a new preset keeps the settings changed on top of it unless
      // reset is true; settings sets or (with null) clears single overrides.
      const w = patch.workflow;
      if (!isObj(w)) throw new Refused('workflow must be an object');
      for (const k of Object.keys(w)) if (!['preset', 'settings', 'reset'].includes(k)) throw new Refused(`workflow.${k} cannot be changed from the dashboard`);
      const preset = 'preset' in w ? oneOf(w.preset, PRESETS, 'workflow preset') : (next.workflow?.preset ?? 'standard');
      let overrides: Partial<WorkflowSettings> = 'reset' in w && bool(w.reset, 'workflow reset') ? {} : { ...(next.workflow?.overrides ?? {}) };
      if ('settings' in w) {
        const st = w.settings;
        if (!isObj(st)) throw new Refused('workflow settings must be an object');
        for (const [k, v] of Object.entries(st)) {
          if (!SETTING_KEYS.includes(k as keyof WorkflowSettings)) throw new Refused(`workflow.settings.${k} is not a workflow setting`);
          const key = k as keyof WorkflowSettings;
          if (v === undefined) continue;
          try {
            // null clears a setting back to the preset, except where null is itself a value.
            if (v === null && key !== 'challenger' && key !== 'maxReviewLines' && key !== 'maxTaskCost') delete overrides[key];
            else (overrides as any)[key] = checkSetting(key, v);
          } catch (e) {
            if (e instanceof WorkflowError) throw new Refused(e.message);
            throw e;
          }
        }
      }
      overrides = tidyOverrides(preset, overrides);
      if (preset === 'standard' && !Object.keys(overrides).length) delete next.workflow;
      else next.workflow = { preset, overrides };
    }

    validateProject(next);
    for (const k of known) if (JSON.stringify((p as any)[k] ?? null) !== JSON.stringify((next as any)[k] ?? null)) changed.push(k);
    return { next, changed };
  } catch (e) {
    return { error: (e as Error).message.replace(/^project [^:]+: /, '') };
  }
}
