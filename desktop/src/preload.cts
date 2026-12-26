// Runs in the window beside the dashboard. It tells the app which theme the person picked there, so the
// title bar, the menus and the window's own background match the page, and gives the page three calls
// (window.masnaDesktop) for the app's Notifications and Start at Login switches: read both, set one,
// hear a change. The page gets nothing else, and the app checks every call (desktop/src/switches.ts).
// A sandboxed window only runs CommonJS here, hence require and the .cts name.
const { contextBridge, ipcRenderer } = require('electron') as typeof import('electron');

// The dashboard's key (dashboard/lib/theme.ts); test/desktop.test.ts keeps the two equal.
const THEME_KEY = 'sf-theme';
// The same names as SWITCHES in switches.ts.
const SWITCHES = { get: 'masna:switches', set: 'masna:set-switch', changed: 'masna:switches-changed' } as const;

const tell = (): void => {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(THEME_KEY);
  } catch {
    // no storage: as the computer has it
  }
  ipcRenderer.send('masna:theme', stored);
};

contextBridge.exposeInMainWorld('masnaDesktop', {
  switches: (): Promise<unknown> => ipcRenderer.invoke(SWITCHES.get),
  setSwitch: (name: string, on: boolean): Promise<unknown> => ipcRenderer.invoke(SWITCHES.set, name, on),
  /** Calls `heard` when a switch changed in the app's menus; the answer stops it. */
  onSwitches: (heard: (now: unknown) => void): (() => void) => {
    const listen = (_e: unknown, now: unknown): void => heard(now);
    ipcRenderer.on(SWITCHES.changed, listen);
    return () => void ipcRenderer.removeListener(SWITCHES.changed, listen);
  },
});

// The dashboard writes its choice, then sets data-theme on <html>: each time it does, look again.
window.addEventListener('DOMContentLoaded', () => {
  tell();
  new MutationObserver(tell).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
});
