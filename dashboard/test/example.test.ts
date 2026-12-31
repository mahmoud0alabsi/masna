import test from 'node:test';
import assert from 'node:assert/strict';
import { actionFor, answerFor, leavesExample, placeCard, shiftTimes, showsWelcome, STOPS, welcomeRoute, type Recording } from '../lib/example.ts';
import { parseRoute } from '../lib/route.ts';

const recording: Recording = {
  now: Date.parse('2026-01-01T00:00:00.000Z'),
  bodies: ['{"a":1}', '{"a":2}', '{"a":3}'],
  answers: { session: 0, 'tasks/6': [1, ...Array(8).fill(1), ...Array(18).fill(2)], insights: 2 },
};

test('the recording answers a path for what the visitor has done, with or without its query', () => {
  assert.equal(answerFor(recording, 'session', [0, 0, 0]), '{"a":1}');
  assert.equal(answerFor(recording, 'tasks/6', [0, 0, 0]), '{"a":2}');
  assert.equal(answerFor(recording, 'tasks/6', [1, 0, 0]), '{"a":3}');
  assert.equal(answerFor(recording, 'insights?period=week', [0, 0, 0]), '{"a":3}');
  assert.equal(answerFor(recording, 'nothing', [0, 0, 0]), null);
});

test('only the three waiting tasks react to a button', () => {
  assert.deepEqual(actionFor('projects/budget-app/prs/44/merge'), [1, 1]);
  assert.deepEqual(actionFor('tasks/5/send-back'), [0, 2]);
  assert.deepEqual(actionFor('tasks/7/approve'), [2, 1]);
  assert.equal(actionFor('kill'), null);
});

test('times move by how old the recording is, and dates by whole days', () => {
  const day = 86_400_000;
  assert.equal(shiftTimes('{"at":"2026-01-01T10:00:00.000Z","day":"2025-12-31","n":"v2026"}', 2 * day + 60_000), '{"at":"2026-01-03T10:01:00.000Z","day":"2026-01-02","n":"v2026"}');
});

test('the welcome screen is for a first launch with nothing done yet', () => {
  assert.equal(showsWelcome({ seen: false, hasWork: false }), true);
  assert.equal(showsWelcome({ seen: true, hasWork: false }), false);
  assert.equal(showsWelcome({ seen: false, hasWork: true }), false);
  assert.equal(welcomeRoute(parseRoute('/')), true);
  assert.equal(welcomeRoute(parseRoute('/get-started')), true);
  assert.equal(welcomeRoute(parseRoute('/p/web/inbox')), true);
  assert.equal(welcomeRoute(parseRoute('/p/web/tasks/3')), false);
});

test('a page that is not the example’s ends the example', () => {
  assert.equal(leavesExample(parseRoute('/get-started')), true);
  assert.equal(leavesExample(parseRoute('/p/web/tasks/3')), true);
  assert.equal(leavesExample(parseRoute('/p/budget-app/tasks/6')), false);
  assert.equal(leavesExample(parseRoute('/settings')), false);
});

test('there are five stops, each on a page of the example', () => {
  assert.equal(STOPS.length, 5);
  for (const s of STOPS) assert.equal(leavesExample(parseRoute(s.path)), false, s.path);
});

test('the card stands beside what it points at and stays in the window', () => {
  const card = { width: 300, height: 160 };
  const view = { width: 1200, height: 800 };
  const overlaps = (a: { left: number; top: number }, t: { left: number; top: number; width: number; height: number }) =>
    a.left < t.left + t.width && a.left + card.width > t.left && a.top < t.top + t.height && a.top + card.height > t.top;
  for (const target of [
    { left: 220, top: 120, width: 320, height: 90 }, // a row in a list
    { left: 560, top: 160, width: 620, height: 200 }, // the pipeline
    { left: 1030, top: 750, width: 150, height: 36 }, // the button in the corner
  ]) {
    const at = placeCard(target, card, view);
    assert.equal(overlaps(at, target), false, JSON.stringify({ target, at }));
    assert.ok(at.left >= 0 && at.top >= 0 && at.left + card.width <= view.width && at.top + card.height <= view.height);
  }
  assert.deepEqual(placeCard(null, card, view), { left: 884, top: 624 });
});
