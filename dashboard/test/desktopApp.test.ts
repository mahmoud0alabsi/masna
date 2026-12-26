import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { desktopApp, readSwitches } from '../lib/desktopApp.ts';

describe('the desktop app\'s switches', () => {
  const calls = { switches: async () => ({}), setSwitch: async () => ({}), onSwitches: () => () => {} };

  it('finds the app\'s calls only where the page runs inside the app', () => {
    assert.equal(desktopApp({ masnaDesktop: calls }), calls);
    for (const browser of [{}, null, undefined, { masnaDesktop: null }, { masnaDesktop: 'yes' }]) assert.equal(desktopApp(browser), null);
  });

  it('does not show switches for an app that lacks one of the calls', () => {
    assert.equal(desktopApp({ masnaDesktop: { switches: calls.switches, setSwitch: calls.setSwitch } }), null);
    assert.equal(desktopApp({ masnaDesktop: { ...calls, onSwitches: true } }), null);
  });

  it('reads both switches from the app\'s answer, and nothing from a refusal', () => {
    assert.deepEqual(readSwitches({ notify: true, login: false, more: 1 }), { notify: true, login: false });
    for (const bad of [null, undefined, 'on', {}, { notify: true }, { notify: 'yes', login: false }, { notify: true, login: 1 }]) assert.equal(readSwitches(bad), null);
  });
});
