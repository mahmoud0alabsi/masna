import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveTheme, themeBootstrap, THEME_KEY } from '../lib/theme.ts';

const run = (storage: { getItem(k: string): string | null }, dark: boolean) => {
  const doc = { documentElement: { dataset: {} as Record<string, string> } };
  new Function('document', 'localStorage', 'matchMedia', themeBootstrap)(doc, storage, () => ({ matches: dark }));
  return doc.documentElement.dataset.theme;
};

describe('themes', () => {
  it('resolves a stored choice, system, missing and invalid values', () => {
    assert.equal(resolveTheme('dark', false), 'dark');
    assert.equal(resolveTheme('light', true), 'light');
    assert.equal(resolveTheme('system', true), 'dark');
    assert.equal(resolveTheme(null, false), 'light');
    assert.equal(resolveTheme('purple', true), 'dark');
  });

  it('themeBootstrap sets data-theme from storage', () => {
    assert.equal(THEME_KEY, 'sf-theme');
    assert.equal(run({ getItem: (k) => (k === 'sf-theme' ? 'light' : null) }, true), 'light');
    assert.equal(run({ getItem: () => null }, true), 'dark');
  });

  it('themeBootstrap survives a throwing localStorage', () => {
    assert.equal(run({ getItem: () => { throw new Error('denied'); } }, true), 'dark');
    assert.equal(run({ getItem: () => { throw new Error('denied'); } }, false), 'light');
  });
});
