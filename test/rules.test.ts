import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DRAFT_TASK, MAX_RULES, readRules, rulesBlock } from '../src/rules.ts';
import { FakeHost, project } from './helpers.ts';

describe('MASNA.md', () => {
  it('is read from the default branch, and only from there', async () => {
    const host = new FakeHost();
    host.files.set('some-pr-branch:MASNA.md', 'Anything goes.');
    assert.equal(await readRules(project('web'), host), null);
    host.files.set('main:MASNA.md', '\n- Money is integer cents.\n');
    assert.deepEqual(await readRules(project('web'), host), { text: '- Money is integer cents.', branch: 'main' });
    host.files.set('main:MASNA.md', '  \n');
    assert.equal(await readRules(project('web'), host), null);
  });

  it('tells builders to follow the rules and reviewers to judge by them', () => {
    const rules = '- Money is integer cents.';
    assert.match(rulesBlock(rules, false), /Money is integer cents[\s\S]*Follow them/);
    assert.doesNotMatch(rulesBlock(rules, false), /P4/);
    assert.match(rulesBlock(rules, true), /Judge the change against them[\s\S]*P4 or higher[\s\S]*"MASNA\.md:"/);
  });

  it('cuts a file that is too long, and says so', () => {
    const block = rulesBlock('x'.repeat(MAX_RULES + 500), false);
    assert.ok(block.length < MAX_RULES + 1_500);
    assert.match(block, /is longer than/);
  });

  it('asks for a draft that changes only the file', () => {
    assert.match(DRAFT_TASK.title, /MASNA\.md/);
    assert.match(DRAFT_TASK.body, /Change no other file/);
    assert.match(DRAFT_TASK.body, /need a person[\s\S]*not bans/);
    assert.ok(DRAFT_TASK.title.length <= 200);
  });
});
