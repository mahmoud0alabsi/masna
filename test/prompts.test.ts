import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildPrompt, challengePrompt, fixPrompt, lensPrompt, parseDeviations, parsePlan, parseReview, parseViews, planPrompt, reviewPrompt } from '../src/agents/prompts.ts';
import type { Task } from '../src/tasks/types.ts';
import { BUILTIN_LENSES } from '../src/lens-names.ts';

const task = { id: 3, title: 'Add CSV export', body: 'Users want CSV', plan: 'Plan text', reviseNotes: null } as unknown as Task;
const fence = (o: unknown) => '```json\n' + JSON.stringify(o) + '\n```';

describe('prompts', () => {
  it('carries the task, the plan and revise notes', () => {
    assert.match(planPrompt(task, null), /Add CSV export[\s\S]*Users want CSV/);
    assert.match(planPrompt(task, 'keep old API'), /keep old API/);
    assert.match(buildPrompt(task), /Plan text/);
    assert.match(reviewPrompt(task, 'diff --git a/x', { ok: false, output: 'FAIL x' }), /FAIL x/);
    assert.match(fixPrompt(task, [{ severity: 'blocking', file: 'a.ts', message: 'null check' }]), /a\.ts[\s\S]*null check/);
  });

  it('tells plan and review agents to end with a JSON block', () => {
    assert.match(planPrompt(task, null), /```json/);
    assert.match(reviewPrompt(task, '', { ok: true, output: '' }), /```json/);
  });
});

describe('plan revision notes', () => {
  const noted = { ...task, reviseNotes: 'Do not add a library' } as Task;

  it('gives the planner the plan the notes are about', () => {
    assert.match(planPrompt(noted, noted.reviseNotes), /previous plan[\s\S]*Plan text[\s\S]*Do not add a library/i);
    assert.doesNotMatch(planPrompt(task, null), /previous plan/i);
  });

  it('keeps the notes, word for word, in front of the builder, reviewer and fixer', () => {
    for (const p of [buildPrompt(noted), reviewPrompt(noted, '', { ok: true, output: '' }), fixPrompt(noted, [])]) assert.match(p, /Do not add a library/);
    for (const p of [buildPrompt(task), reviewPrompt(task, '', { ok: true, output: '' }), fixPrompt(task, [])]) assert.doesNotMatch(p, /asked for while reviewing/);
  });
});

describe('visual check', () => {
  it('asks for screens only when the check is on', () => {
    assert.doesNotMatch(buildPrompt(task), /Visual check/);
    assert.match(buildPrompt(task, [], true), /List the screens to open as "views"/);
    assert.doesNotMatch(fixPrompt(task, []), /Visual check/);
    assert.doesNotMatch(reviewPrompt(task, '', { ok: true, output: '' }), /## Screens/);
  });

  it('a fix for PR comments asks for the notes and the screens in one JSON block', () => {
    const p = fixPrompt(task, [{ severity: 'blocking', author: 'sara', message: 'x' }], [], [{ path: '/', steps: [] }]);
    const blocks = [...p.matchAll(/```json\n(.*)\n```/g)].map((m) => Object.keys(JSON.parse(m[1])));
    assert.deepEqual(blocks, [['deviations', 'comments', 'views']]);
  });

  it('reads the screens an agent lists, and drops any it cannot follow', () => {
    const views = [
      { path: '/goals', steps: [{ fill: 'Goal name', with: 'Trip' }, { click: ' Edit ' }] },
      { path: 'https://evil.example', steps: [] }, { path: '//evil.example', steps: [] },
      { path: '/x', steps: [{ run: 'rm' }] }, { path: '/plain' }, null,
    ];
    assert.deepEqual(parseViews(fence({ deviations: [], views })), [
      { path: '/goals', steps: [{ fill: 'Goal name', with: 'Trip' }, { click: 'Edit' }] }, { path: '/plain', steps: [] },
    ]);
    assert.equal(parseViews('no json'), null);
    assert.equal(parseViews(fence({ deviations: [] })), null);
  });
});

describe('parsing agent output', () => {
  it('splits a plan into markdown and the files it will touch', () => {
    const p = parsePlan(`## Plan\nDo it.\n## Steps\n1. Do it\n\n${fence({ files: ['src/a.ts', 'test/a.test.ts'], steps: ['Do it'] })}`);
    assert.deepEqual(p.files, ['src/a.ts', 'test/a.test.ts']);
    assert.equal(p.markdown, '## Plan\nDo it.\n## Steps\n1. Do it');
  });

  it('uses the last JSON block', () => {
    const p = parsePlan(`x\n## Steps\n1. a\n${fence({ files: ['old.ts'] })}\nmore\n${fence({ files: ['new.ts'], steps: ['a'] })}`);
    assert.deepEqual(p.files, ['new.ts']);
  });

  it('refuses output without plan JSON', () => {
    assert.throws(() => parsePlan('I could not finish.'), /no plan JSON/);
    assert.throws(() => parsePlan(fence({ nope: 1 })), /no plan JSON/);
    assert.throws(() => parsePlan(`## Plan\n${fence({ files: [] })}`), /no files/);
    assert.throws(() => parsePlan(fence({ files: ['a.ts'] })), /no plan text/);
  });

  it('reads review findings and refuses anything else', () => {
    const r = parseReview(`Looks mostly fine.\n${fence({ summary: 'ok', findings: [{ severity: 'minor', message: 'naming' }] })}`);
    assert.deepEqual(r, { summary: 'ok', findings: [{ severity: 'minor', priority: 2, message: 'naming' }], checklist: null }, 'an old-style answer still reads: minor is P2');
    assert.equal(parseReview(fence({ summary: 's', findings: [{ severity: 'blocking', message: 'x' }] })).findings[0].priority, 4, 'blocking is P4');
    assert.throws(() => parseReview(fence({ summary: 's', findings: [{ severity: 'urgent', message: 'x' }] })), /no review JSON/);
    assert.throws(() => parseReview(fence({ summary: 's', findings: [{ severity: 'P6', message: 'x' }] })), /no review JSON/);
    assert.throws(() => parseReview('All good!'), /no review JSON/);
  });
});

describe('review findings with P1 to P5', () => {
  it('reads severity, lines, evidence and confidence, and drops what is malformed', () => {
    const r = parseReview(fence({
      summary: 's',
      findings: [
        { severity: 'P5', file: 'src/a.ts', lines: [3, 9], evidence: 'rm -rf $DIR', confidence: 'high', message: 'deletes the home folder' },
        { severity: 'p3', lines: [0, 'x'], confidence: 'sure', evidence: '  ', message: 'edge case' },
        { severity: 1, message: 'style' },
      ],
    }));
    assert.deepEqual(r.findings, [
      { severity: 'blocking', priority: 5, file: 'src/a.ts', lines: [3, 9], evidence: 'rm -rf $DIR', confidence: 'high', message: 'deletes the home folder' },
      { severity: 'minor', priority: 3, message: 'edge case' },
      { severity: 'minor', priority: 1, message: 'style' },
    ]);
  });

  it('asks the reviewer for P1 to P5 with evidence, and the fixer sees them', () => {
    const t = { id: 1, title: 'x', body: '', plan: 'p' } as any;
    const prompt = reviewPrompt(t, 'diff', { ok: true, output: '' });
    assert.match(prompt, /P5 critical/);
    assert.match(prompt, /"severity": "P4".*"evidence"/);
    const fix = fixPrompt(t, [{ severity: 'blocking', priority: 5, file: 'src/a.ts', lines: [3, 9], evidence: 'rm -rf', message: 'bad' }]);
    assert.match(fix, /\[P5 blocking\] src\/a\.ts:3-9: bad\n   Evidence: rm -rf/);
  });
});

describe('proof: plan steps, deviations, checklist', () => {
  const plan = (steps: string[], md = '## Steps\n1. Add CSV export button\n2. Escape notes', extra: object = {}) =>
    `### What will change\nCSV.\n\n${md}\n\n${fence({ files: ['src/a.ts'], steps, ...extra })}`;

  it('reads steps and pages from the plan', () => {
    const p = parsePlan(plan(['Add CSV export button', 'Escape notes'], undefined, { pages: ['/history', 'x', '/a', '/b', '/c', '/d', '/e', '/f'] }));
    assert.deepEqual(p.steps, ['Add CSV export button', 'Escape notes']);
    assert.deepEqual(p.pages, ['/history', '/a', '/b', '/c', '/d', '/e']);
  });

  it('refuses a plan whose JSON steps do not match its ## Steps list', () => {
    assert.throws(() => parsePlan(plan(['Add CSV export button', 'Something else'])), /## Steps/);
    assert.throws(() => parsePlan(plan(['Add CSV export button', 'Escape notes'], 'no list here')), /## Steps/);
    assert.throws(() => parsePlan(plan([])), /## Steps/);
    const many = [...Array(13)].map((_, i) => `s${i + 1}`);
    assert.throws(() => parsePlan(plan(many, `## Steps\n${many.map((s, i) => `${i + 1}. ${s}`).join('\n')}`)), /## Steps/);
  });

  it('reads deviations leniently', () => {
    assert.deepEqual(parseDeviations('no json'), []);
    assert.deepEqual(parseDeviations(`done\n${fence({ deviations: [{ step: 2, reason: 'not needed' }, { step: 'x' }] })}`), [{ step: 2, reason: 'not needed' }]);
  });

  it('reads the review checklist, and a bad one is null without failing the review', () => {
    const checklist = [{ step: 1, status: 'done', where: [{ file: 'src/a.ts', lines: [3, 9] }], tests: ['exports CSV'] }];
    assert.deepEqual(parseReview(fence({ summary: 's', findings: [], checklist })).checklist, checklist);
    const bad = parseReview(fence({ summary: 's', findings: [{ severity: 'minor', message: 'x' }], checklist: 'oops' }));
    assert.equal(bad.checklist, null);
    assert.equal(bad.findings.length, 1);
    assert.equal(parseReview(fence({ summary: 's', findings: [] })).checklist, null);
  });

  it('the build and fix prompts list the steps and ask for deviations; review asks for a checklist', () => {
    const steps = ['Add CSV export button', 'Escape notes'];
    assert.match(buildPrompt(task, steps), /1\. Add CSV export button[\s\S]*"deviations"/);
    assert.match(fixPrompt(task, [], steps), /2\. Escape notes[\s\S]*"deviations"/);
    assert.match(reviewPrompt(task, '', { ok: true, output: '' }, steps, [{ step: 2, reason: 'merged into 1' }]), /merged into 1[\s\S]*"checklist"/);
    assert.match(planPrompt(task, null), /## Steps[\s\S]*"steps"/);
  });
});

describe('what the planner and reviewers are told about facts', () => {
  const t = { id: 1, num: 1, project: 'web', source: 'dashboard', title: 'T', body: 'b', plan: null, reviseNotes: null } as unknown as Task;
  const tests = { ok: true, output: 'ok' };
  it('says they cannot run commands, and that what they could not check must not block', () => {
    for (const p of [reviewPrompt(t, 'd', tests), lensPrompt(t, 'd', tests, { name: 'Security', focus: 'x' }, []), planPrompt(t, null, '.masna/policy.yml'), challengePrompt(t, 'd', tests, [])]) {
      assert.match(p, /cannot run commands/);
    }
    assert.match(reviewPrompt(t, 'd', tests), /"verified": false/);
  });
  it('reads "verified": false, and what the reviewer said of earlier findings', () => {
    const r = parseReview('```json\n{"findings": [{"severity": "P4", "message": "m", "verified": false}], "earlier": [{"id": 2, "status": "fixed"}, {"id": 3, "status": "open"}, {"id": 4, "status": "maybe"}]}\n```');
    assert.equal(r.findings[0].unverified, true);
    assert.deepEqual([...r.earlier!], [[2, 'fixed'], [3, 'open']]);
  });
  // The reviewer is shown them as E1, E2, and answers in kind.
  it('reads an earlier finding named E7 as it reads 7', () => {
    const r = parseReview('```json\n{"findings": [], "earlier": [{"id": "E1", "status": "fixed"}, {"id": "e2", "status": "open"}, {"id": "3", "status": "fixed"}, {"id": "E", "status": "fixed"}, {"id": "2x", "status": "fixed"}]}\n```');
    assert.deepEqual([...r.earlier!], [[1, 'fixed'], [2, 'open'], [3, 'fixed']]);
  });
  it('gives the reviewer the earlier findings to check, and what the last fix changed', () => {
    const p = reviewPrompt(t, 'diff --git a/a b/a\n', tests, [], [], undefined, '', { findings: [{ id: 7, finding: { severity: 'blocking', priority: 4, file: 'a.ts', message: 'leak' } }], fix: 'diff --git a/a.ts b/a.ts\n+closed\n' });
    assert.match(p, /## Findings from earlier rounds/);
    assert.match(p, /E7 \[P4\] a\.ts: leak/);
    assert.match(p, /## What the last fix changed/);
    assert.match(p, /"earlier": \[/);
    assert.doesNotMatch(reviewPrompt(t, 'd', tests), /earlier rounds/);
  });
});

describe('a finding in parts', () => {
  const answer = (f: object) => '```json\n' + JSON.stringify({ summary: 's', findings: [f] }) + '\n```';

  it('keeps title, problem and fix apart, and joins them into the message', () => {
    const [f] = parseReview(answer({ severity: 'P4', title: 'Empty file crashes', problem: 'An empty upload throws', fix: 'Return early.' })).findings;
    assert.deepEqual([f.title, f.problem, f.fix, f.message], ['Empty file crashes', 'An empty upload throws', 'Return early.', 'Empty file crashes. An empty upload throws. Fix: Return early.']);
  });

  it('still takes a finding with only a message', () => {
    const [f] = parseReview(answer({ severity: 'P2', message: 'rename it' })).findings;
    assert.deepEqual([f.message, f.problem], ['rename it', undefined]);
  });
});

describe('what reviewers are told about rules', () => {
  const task = { title: 'Cancel events', body: 'Cancelled is final.', plan: null, reviseNotes: null } as any;
  const tests = { ok: true, output: '' };
  const general = reviewPrompt(task, '', tests);
  const specialist = lensPrompt(task, '', tests, BUILTIN_LENSES['edge-cases'], []);

  it('rates an action a status or permission should refuse as P4', () => {
    for (const p of [general, specialist]) assert.match(p, /P4 major: .*action allowed that a status or permission should refuse/);
  });

  it('asks the general and Edge cases reviewers to check the rules the code already applies', () => {
    assert.match(general, /rules the code already applies/);
    assert.match(specialist, /rule the code already applies/);
  });
});
