// The Masna desktop app puts three calls on the page (window.masnaDesktop, from desktop/src/preload.cts)
// for its own Notifications and Start at login switches. In a browser there is no such thing.

export interface AppSwitches {
  notify: boolean;
  login: boolean;
}

export interface DesktopApp {
  switches(): Promise<unknown>;
  setSwitch(name: keyof AppSwitches, on: boolean): Promise<unknown>;
  /** Calls `heard` when a switch changed in the app's menus; the answer stops it. */
  onSwitches(heard: (now: unknown) => void): () => void;
}

/** The app's calls when the page runs inside it; null in a browser, or in an app too old to have them. */
export function desktopApp(w: unknown): DesktopApp | null {
  const app = (w as { masnaDesktop?: Partial<DesktopApp> } | null | undefined)?.masnaDesktop;
  if (!app || typeof app.switches !== 'function' || typeof app.setSwitch !== 'function' || typeof app.onSwitches !== 'function') return null;
  return app as DesktopApp;
}

/** What the app answered, when it is both switches; null when it refused or said something else. */
export function readSwitches(v: unknown): AppSwitches | null {
  const s = v as Partial<AppSwitches> | null | undefined;
  if (!s || typeof s.notify !== 'boolean' || typeof s.login !== 'boolean') return null;
  return { notify: s.notify, login: s.login };
}
