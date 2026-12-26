// Runs in the window beside the dashboard. It tells the app which theme the person picked there (and hands
// that choice back to a page that lost it), so the
// title bar, the menus and the window's own background match the page, and gives the page its calls
// (window.masnaDesktop): three for the app's Notifications and Start at Login switches (read both, set
// one, hear a change) and four for the window's top (what it is, hear a change, go back, go forward).
// On a Mac it also marks <html> before the page paints, so the page leaves room for the window's
// buttons. The page gets nothing else, and the app checks every call (desktop/src/switches.ts,
// desktop/src/window-top.ts).
// A sandboxed window only runs CommonJS here, hence require and the .cts name.
const { contextBridge, ipcRenderer } = require('electron') as typeof import('electron');

// The dashboard's key (dashboard/lib/theme.ts); test/desktop.test.ts keeps the two equal.
const THEME_KEY = 'sf-theme';
// The same names as SWITCHES in switches.ts.
const SWITCHES = { get: 'masna:switches', set: 'masna:set-switch', changed: 'masna:switches-changed' } as const;

// The same names as WINDOW_TOP in window-top.ts.
const WINDOW_TOP = { now: 'masna:window-top-now', get: 'masna:window-top', changed: 'masna:window-top-changed', go: 'masna:go' } as const;
// The attribute on <html> the dashboard's styles look for (dashboard/app/globals.css): `inset` while
// macOS draws the window's buttons over the page, `full` in full screen on a Mac, absent elsewhere.
const TOP_ATTR = 'data-masna-top';

// The same name as KEPT_THEME in settings.ts.
const KEPT_THEME = 'masna:kept-theme';

// The page keeps its choice per address, and the address changes when Masna gets another port. Before the
// page reads it, a page that has none takes the Dark or Light the app remembers.
try {
  if (localStorage.getItem(THEME_KEY) === null) {
    const kept: unknown = ipcRenderer.sendSync(KEPT_THEME);
    if (kept === 'dark' || kept === 'light') localStorage.setItem(THEME_KEY, kept);
  }
} catch {
  // no storage: as the computer has it
}

let top: unknown = null;
const markTop = (): void => {
  const html = document.documentElement;
  if (!html) return;
  if (top === 'inset' || top === 'full') html.setAttribute(TOP_ATTR, top);
  else html.removeAttribute(TOP_ATTR);
};
// Asked now, ahead of the page's first paint: a row that appeared later would push the sidebar down.
try {
  top = ipcRenderer.sendSync(WINDOW_TOP.now);
} catch {
  // an app that does not answer: a title bar of the system
}
if (top === 'inset' || top === 'full') {
  if (document.documentElement) markTop();
  else {
    // This runs before the page has its <html>: mark it the moment it is there.
    const waits = new MutationObserver(() => {
      if (!document.documentElement) return;
      waits.disconnect();
      markTop();
    });
    waits.observe(document, { childList: true });
  }
}
ipcRenderer.on(WINDOW_TOP.changed, (_e: unknown, now: unknown) => {
  top = (now as { top?: unknown } | null)?.top ?? null;
  markTop();
});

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
  windowTop: (): Promise<unknown> => ipcRenderer.invoke(WINDOW_TOP.get),
  /** Calls `heard` when the window went into or out of full screen, or moved in its history; the answer stops it. */
  onWindowTop: (heard: (now: unknown) => void): (() => void) => {
    const listen = (_e: unknown, now: unknown): void => heard(now);
    ipcRenderer.on(WINDOW_TOP.changed, listen);
    return () => void ipcRenderer.removeListener(WINDOW_TOP.changed, listen);
  },
  goBack: (): void => ipcRenderer.send(WINDOW_TOP.go, 'back'),
  goForward: (): void => ipcRenderer.send(WINDOW_TOP.go, 'forward'),
});

// The dashboard writes its choice, then sets data-theme on <html>: each time it does, look again.
window.addEventListener('DOMContentLoaded', () => {
  tell();
  new MutationObserver(tell).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
});
