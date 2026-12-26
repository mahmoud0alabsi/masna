// Notifications and Start at Login, as the dashboard's Settings page may read and change them. The menu
// of the app's icon has both, but a desktop without tray icons shows no such menu, and the menus of the
// window stay hidden until Alt. main.ts answers these messages; preload.cts sends them.

export interface Switches {
  notify: boolean;
  login: boolean;
}
export type SwitchName = keyof Switches;

/** The page asks for both, asks to set one, and is told when either changed elsewhere. test/desktop.test.ts keeps preload.cts equal. */
export const SWITCHES = { get: 'masna:switches', set: 'masna:set-switch', changed: 'masna:switches-changed' } as const;

/** What the page asked to change, when it is one of the two and plainly on or off; anything else is refused. */
export function switchChange(name: unknown, on: unknown): { name: SwitchName; on: boolean } | null {
  if ((name !== 'notify' && name !== 'login') || typeof on !== 'boolean') return null;
  return { name, on };
}

/** Only a page of the Masna this window shows may ask, never another site that got into the window. */
export function isDashboard(url: unknown, origin: string): boolean {
  if (typeof url !== 'string' || !origin) return false;
  try {
    return new URL(url).origin === new URL(origin).origin;
  } catch {
    return false;
  }
}

/** The window's own menus: at the top of the screen on a Mac; on Linux and Windows hidden in the window until Alt. */
export const menuStrip = (platform: string = process.platform): { autoHideMenuBar?: true } => (platform === 'darwin' ? {} : { autoHideMenuBar: true });
