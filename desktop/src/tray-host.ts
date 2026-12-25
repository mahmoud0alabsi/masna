// Whether this Linux desktop shows tray icons at all. Ubuntu, Mint and KDE do; GNOME on its own (Debian,
// Fedora) does not. Electron does not say, so this asks the session's message bus who shows them.
import { execFile } from 'node:child_process';

const ASK: [string, string[]][] = [
  ['gdbus', ['call', '--session', '--dest', 'org.freedesktop.DBus', '--object-path', '/org/freedesktop/DBus', '--method', 'org.freedesktop.DBus.NameHasOwner', 'org.kde.StatusNotifierWatcher']],
  ['dbus-send', ['--session', '--print-reply', '--dest=org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus.NameHasOwner', 'string:org.kde.StatusNotifierWatcher']],
];

export type Run = (cmd: string, args: string[]) => Promise<string>;
const run: Run = (cmd, args) => new Promise((resolve, reject) => execFile(cmd, args, { timeout: 3000 }, (e, out) => (e ? reject(e) : resolve(out))));

/** False too when nobody can say: an app without a window or an icon would be lost. */
export async function hasTray(ask: Run = run, platform: string = process.platform): Promise<boolean> {
  if (platform === 'win32') return true;
  for (const [cmd, args] of ASK) {
    try {
      return /\btrue\b/.test(await ask(cmd, args));
    } catch {
      // that command is not here, or there is no bus: ask the next
    }
  }
  return false;
}

/** At login the panel may come up after the app: waits a little for it. */
export async function trayComesUp(ms = 15_000, look: () => Promise<boolean> = hasTray): Promise<boolean> {
  for (const end = Date.now() + ms; ; ) {
    if (await look()) return true;
    if (Date.now() >= end) return false;
    await new Promise((r) => setTimeout(r, Math.min(500, ms)));
  }
}
