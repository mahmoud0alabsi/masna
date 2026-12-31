import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { answersNote, questionItems, countItems, earlierSummary, filesByFolder, planFileRows, planLayout, planRole, planSteps, planStory, replacedBecause, splitLead } from '../lib/plan.ts';

const PLAN = [
  '### What will change and why',
  '- Money is split into accounts.',
  '- Transfers are stored apart.',
  '### Approach',
  'Pure functions in `src/lib/accounts.ts`.',
  '### Files',
  '- `src/lib/accounts.ts` (new), `src/lib/csv.ts`',
  '- Tests: `src/lib/accounts.test.ts` (new)',
  '### Tests',
  '- A balance counts every month.',
  '- A transfer to the same account is refused.',
  '### Risks and open questions',
  '- **Size:** over 500 lines.',
  '  - It may need splitting.',
  '## Steps',
  '1. Add the types.',
  '2. Add the tests.',
].join('\n');

describe('plan layout', () => {
  it('names the parts a reviewer checks', () => {
    assert.deepEqual(['Files', 'Files to touch', 'Tests', 'Test plan', 'Out of scope', 'Approach', 'Testing notes'].map(planRole), ['files', 'files', 'tests', 'tests', 'scope', 'other', 'other']);
  });

  it('sorts a plan that follows the headings, and keeps the rest in the order written', () => {
    const p = planLayout(PLAN);
    assert.equal(p.shaped, true);
    assert.equal(p.summary?.title, 'What will change and why');
    assert.deepEqual(p.risks.map((x) => x.title), ['Risks and open questions']);
    assert.equal(p.steps?.body, '1. Add the types.\n2. Add the tests.');
    assert.ok(p.files && p.tests);
    assert.deepEqual(p.other.map((x) => x.title), ['Approach']);
    assert.equal(p.intro, '');
  });

  it('leaves a plan without the headings as written', () => {
    assert.equal(planLayout('Rename it.\n\n1. One\n2. Two').shaped, false);
    assert.equal(planLayout('## Background\nText.\n## Design\nMore.').shaped, false);
    const p = planLayout('In short: undo.\n\n## Steps\n1. One');
    assert.equal(p.shaped, true);
    assert.equal(p.intro, 'In short: undo.');
  });

  it('keeps a second part of the same kind among the others', () => {
    const p = planLayout('## Steps\n1. One\n## Notes\nx\n## Steps\n1. Again');
    assert.equal(p.steps?.body, '1. One');
    assert.deepEqual(p.other.map((x) => x.title), ['Notes', 'Steps']);
  });
});

describe('risks and open questions', () => {
  it('keeps the two apart', () => {
    const p = planLayout('## Risks\n- a\n- b\n## Open questions\n- c\n## Steps\n1. One');
    assert.deepEqual(p.questions.map((x) => x.body), ['- c']);
    assert.deepEqual(p.risks.map((x) => x.body), ['- a\n- b']);
    assert.deepEqual(p.other, []);
    assert.deepEqual(['Open question', 'Questions for you', 'Risk', 'Risks'].map(planRole), ['questions', 'questions', 'risks', 'risks']);
  });

  it('reads an earlier plan with both in one part as risks, under its own title', () => {
    const p = planLayout(PLAN);
    assert.deepEqual(p.questions, []);
    assert.deepEqual(p.risks.map((x) => x.title), ['Risks and open questions']);
  });
});

describe('the opening of a plan', () => {
  it('is the first paragraph', () => {
    assert.deepEqual(splitLead('Deleting shows an Undo toast\nfor five seconds.\n\n- detail'), { lead: 'Deleting shows an Undo toast for five seconds.', rest: '- detail' });
    assert.deepEqual(splitLead('Only this.'), { lead: 'Only this.', rest: '' });
  });

  it('is the first bullet when it stands alone', () => {
    assert.deepEqual(splitLead('- Money is split into accounts,\n  each with a balance.\n- Transfers are apart.'), { lead: 'Money is split into accounts, each with a balance.', rest: '- Transfers are apart.' });
  });

  it('is the first sentences of a long paragraph, never cut inside code', () => {
    const long = `Today the button deletes at once. After this change \`a. B\` shows a toast. ${'More detail follows here. '.repeat(20)}`.trim();
    const { lead, rest } = splitLead(`${long}\n\n- detail`);
    assert.ok(lead.startsWith('Today the button deletes at once. After this change `a. B` shows a toast.'));
    assert.ok(lead.length <= 321 && lead.endsWith('.'));
    assert.equal(`${lead} ${rest}`, `${long}\n\n- detail`);
  });

  it('takes nothing from a bullet with bullets of its own, a numbered list, code, or a long opening', () => {
    for (const body of ['- Two things:\n  - one\n  - two', '1. First\n2. Second', '```\ncode\n```', '| a | b |', 'Two changes:\n- one\n- two', `- ${'long '.repeat(100)}`]) assert.deepEqual(splitLead(body), { lead: '', rest: body });
  });
});

describe('counts and steps', () => {
  it('counts top-level items only, outside code', () => {
    assert.equal(countItems('- a\n  - a1\n- b\n```\n- not\n```\n1. c'), 3);
    assert.equal(countItems('Just words.'), 0);
  });

  it('reads a plain numbered list as steps, and nothing else', () => {
    assert.deepEqual(planSteps('1. Add `x`.\n2) Test it.\n'), ['Add `x`.', 'Test it.']);
    assert.equal(planSteps('1. One\nThen some words.'), null);
    assert.equal(planSteps(''), null);
  });
});

describe('the files a plan names', () => {
  it('marks new files, by full path or by name', () => {
    const body = '- `src/lib/accounts.ts` (new), `src/lib/csv.ts`\n- `src/components/App.tsx`, `Panel.tsx` (new)\n- Tests: `src/lib/accounts.test.ts` (new)\n- `docs/guide.md`';
    const { rows, extra } = planFileRows(['src/lib/accounts.ts', 'src/lib/csv.ts', 'src/components/App.tsx', 'src/components/Panel.tsx', 'src/lib/accounts.test.ts', 'docs/guide.md', 'src/lib/budget.test.ts'], body);
    assert.deepEqual(rows.map((r) => r.isNew), [true, false, false, true, true, false, false]);
    assert.ok(rows.every((r) => r.note === ''));
    assert.equal(extra, false);
  });

  it('keeps the note after a path', () => {
    const { rows, extra } = planFileRows(['src/a.ts', 'src/Toast.tsx'], '- `src/a.ts`: add `remove` and `restore`.\n- `src/Toast.tsx` (new): the toast.');
    assert.deepEqual(rows, [
      { path: 'src/a.ts', isNew: false, note: 'add `remove` and `restore`.' },
      { path: 'src/Toast.tsx', isNew: true, note: 'the toast.' },
    ]);
    assert.equal(extra, false);
  });

  it('says when the part holds more than the list shows', () => {
    assert.equal(planFileRows(['MASNA.md'], '- Create `MASNA.md`. No other file changes.').extra, true);
    assert.deepEqual(planFileRows(['a.ts'], ''), { rows: [{ path: 'a.ts', isNew: false, note: '' }], extra: false });
  });

  it('does not take a longer name for a shorter one', () => {
    const { rows } = planFileRows(['src/csv.ts', 'src/csv.test.ts'], '`src/csv.test.ts` (new), `src/csv.ts`');
    assert.deepEqual(rows.map((r) => r.isNew), [false, true]);
  });

  it('groups by folder in the order listed', () => {
    const g = filesByFolder([{ path: 'src/a.ts', isNew: true, note: '' }, { path: 'README.md', isNew: false, note: '' }, { path: 'src/b.ts', isNew: false, note: '' }]);
    assert.deepEqual(g.map((x) => [x.dir, x.files.map((f) => f.name)]), [['src/', ['a.ts', 'b.ts']], ['', ['README.md']]]);
  });
});

describe('the plan in the timeline', () => {
  const s = (at: string, o: object) => ({ at, stage: 'plan', kind: 'done', ...o });
  it('says when the plan was written and approved', () => {
    const story = planStory([s('2026-12-25T15:34:45Z', { stage: 'approve', part: 'approve', icon: 'person' }), s('2026-12-25T15:33:48Z', { part: 'plan' }), s('2026-12-25T15:32:00Z', { kind: 'info' })]);
    assert.deepEqual(story, { writtenAt: '2026-12-25T15:33:48Z', earlier: 0, why: null, approvedAt: '2026-12-25T15:34:45Z' });
  });

  it('knows a plan written again after changes were asked for, and does not count the old approval', () => {
    const story = planStory([
      s('2026-12-25T16:00:00Z', { stage: 'approve', kind: 'needs', part: 'approve', current: true }),
      s('2026-12-25T15:50:00Z', { part: 'plan' }),
      s('2026-12-25T15:40:00Z', { stage: 'approve', kind: 'info', icon: 'person' }),
      s('2026-12-25T15:30:00Z', { part: 'plan' }),
    ]);
    assert.deepEqual(story, { writtenAt: '2026-12-25T15:50:00Z', earlier: 1, why: 'asked', approvedAt: null });
  });

  it('knows a plan written again because the request changed', () => {
    const story = planStory([s('2026-12-25T15:50:00Z', { part: 'plan' }), s('2026-12-25T15:40:00Z', { kind: 'info', icon: 'edit' }), s('2026-12-25T15:30:00Z', { part: 'plan', replaced: true })]);
    assert.equal(story.why, 'request');
    assert.equal(story.earlier, 1);
  });

  it('has nothing to say before a plan is written', () => {
    assert.deepEqual(planStory([]), { writtenAt: null, earlier: 0, why: null, approvedAt: null });
  });
});

describe('the line about earlier plans', () => {
  const none = { earlier: 0, why: null };

  it('says nothing for a first plan', () => {
    assert.equal(earlierSummary(none, []), null);
  });

  it('keeps the old line, with every earlier plan unkept, for a task replanned before plans were kept', () => {
    assert.deepEqual(earlierSummary({ earlier: 1, why: 'asked' }, []), { line: 'It replaces an earlier plan you asked to change', unkept: 1 });
    assert.deepEqual(earlierSummary({ earlier: 1, why: 'request' }, []), { line: 'It replaces an earlier plan written before the request changed', unkept: 1 });
    assert.deepEqual(earlierSummary({ earlier: 3, why: null }, []), { line: 'It replaces 3 earlier plans', unkept: 3 });
  });

  it('takes the reason from the newest kept plan, and counts the plans that were not kept', () => {
    assert.deepEqual(earlierSummary({ earlier: 1, why: null }, [{ why: 'asked' }]), { line: 'It replaces an earlier plan you asked to change', unkept: 0 });
    assert.deepEqual(earlierSummary({ earlier: 3, why: 'asked' }, [{ why: 'request' }, { why: 'asked' }]), { line: 'It replaces 3 earlier plans, the last written before the request changed', unkept: 1 });
    // Planned again after a Retry: no reason to give, whatever the timeline guessed.
    assert.deepEqual(earlierSummary({ earlier: 1, why: 'asked' }, [{ why: 'again' }]), { line: 'It replaces an earlier plan', unkept: 0 });
  });

  it('counts the kept plans when the timeline shows fewer', () => {
    assert.deepEqual(earlierSummary(none, [{ why: 'asked' }, { why: 'asked' }]), { line: 'It replaces 2 earlier plans, the last you asked to change', unkept: 0 });
  });

  it('finishes "Replaced because"', () => {
    assert.deepEqual((['asked', 'request', 'again'] as const).map(replacedBecause), ['you asked for changes', 'the request changed', 'the task was planned again']);
  });
});

describe('answering open questions', () => {
  const body = '- Lock cancelled events?\n  The plan leaves them editable.\n- Who reads the history? No one yet.';

  it('counts no question where the planner wrote that there is none', () => {
    for (const none of ['None.', '- None', 'N/A', 'No open questions.', 'None, everything is clear.']) assert.deepEqual(questionItems(none), [], none);
    assert.equal(questionItems('- None of the pages link here. Add one?').length, 1);
  });

  it('takes each question with the lines under it', () => {
    assert.deepEqual(questionItems(body), ['Lock cancelled events?\nThe plan leaves them editable.', 'Who reads the history? No one yet.']);
  });

  it('sends only the answered ones, and nothing when none is answered', () => {
    const q = questionItems(body);
    assert.equal(answersNote(q, ['', '  ']), null);
    const note = answersNote(q, ['Yes, lock them.'])!;
    assert.match(note, /Question: Lock cancelled events\? The plan leaves them editable\.\nMy answer: Yes, lock them\./);
    assert.match(note, /keep what the plan does/);
    assert.doesNotMatch(note, /Who reads/);
  });
});
