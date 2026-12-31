import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { applyConfigPatch, editableOf } from '../src/api/config-edit.ts';
import { applyPipelineFlags } from '../src/cli-tasks.ts';
import { DEFAULT_BOARD_STATES, DEFAULT_LINEAR_STATES, loadConfig, saveConfig, validateProject, type FactoryConfig } from '../src/config.ts';
import { project } from './helpers.ts';

const URL = 'https://github.com/users/dev/projects/1';

describe('GitHub board settings', () => {
  it('turns on and off from the command line', () => {
    const on = applyPipelineFlags(project('web'), { board: URL });
    assert.deepEqual(on.board, { url: URL, tokenEnv: 'MASNA_BOARD_TOKEN', states: DEFAULT_BOARD_STATES });
    assert.equal(applyPipelineFlags(on, { 'board-token-env': 'GH_BOARD' }).board?.tokenEnv, 'GH_BOARD');
    assert.equal(applyPipelineFlags(on, { board: 'off' }).board, undefined);
    assert.throws(() => applyPipelineFlags(project('web'), { 'board-token-env': 'X' }), /--board/);
  });

  it('turns on and off from the dashboard', () => {
    const on = applyConfigPatch(project('web'), { board: { url: URL } });
    assert.ok('next' in on, JSON.stringify(on));
    assert.deepEqual(editableOf(on.next).board, { url: URL, tokenEnv: 'MASNA_BOARD_TOKEN', restartReopened: false });
    const off = applyConfigPatch(on.next, { board: null });
    assert.ok('next' in off && off.next.board === undefined);
  });

  it('refuses a bad address, a token in place of a name, and Linear beside it', () => {
    const board = { url: URL, tokenEnv: 'MASNA_BOARD_TOKEN', states: { ...DEFAULT_BOARD_STATES } };
    assert.throws(() => validateProject(project('web', { board: { ...board, url: 'https://github.com/dev/web' } })), /board\.url/);
    assert.throws(() => validateProject(project('web', { board: { ...board, tokenEnv: 'ghp_abc' } })), /env var name/);
    assert.throws(() => validateProject(project('web', { board, linear: { apiKeyEnv: 'L', team: 'ENG', label: 'masna', states: { ...DEFAULT_LINEAR_STATES } } })), /not both/);
  });

  it('survives saving and loading masna.yml', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'board-'));
    const board = { url: URL, tokenEnv: 'MASNA_BOARD_TOKEN', states: { ...DEFAULT_BOARD_STATES, new: 'Todo' } };
    saveConfig({ ...loadConfig(home), home, projects: [project('web', { board })] } as FactoryConfig);
    assert.deepEqual(loadConfig(home).projects[0].board, board);
  });
});
