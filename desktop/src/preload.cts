// Runs in the window beside the dashboard and tells the app which theme the person picked there, so the
// title bar, the menus and the window's own background match the page. The page itself gets nothing from this.
// A sandboxed window only runs CommonJS here, hence require and the .cts name.
const { ipcRenderer } = require('electron') as typeof import('electron');

// The dashboard's key (dashboard/lib/theme.ts); test/desktop.test.ts keeps the two equal.
const THEME_KEY = 'sf-theme';

const tell = (): void => {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(THEME_KEY);
  } catch {
    // no storage: as the computer has it
  }
  ipcRenderer.send('masna:theme', stored);
};

// The dashboard writes its choice, then sets data-theme on <html>: each time it does, look again.
window.addEventListener('DOMContentLoaded', () => {
  tell();
  new MutationObserver(tell).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
});
