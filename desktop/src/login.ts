// Start at Login on Linux. Electron only does it on macOS and Windows; here a file in the autostart
// folder does it, which GNOME, KDE, Xfce and the others all read (freedesktop.org's autostart rules).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** What the login start adds to the command, so the app stays in the tray instead of opening its window. */
export const AT_LOGIN = '--at-login';

export const autostartFile = (env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string => {
  const config = env.XDG_CONFIG_HOME;
  return path.join(config && path.isAbsolute(config) ? config : path.join(home, '.config'), 'autostart', 'io.github.mahmoud0alabsi.masna.desktop');
};

/** A program's path as an Exec line wants it. */
const quoted = (p: string): string => `"${p.replace(/["`$\\]/g, '\\$&').replaceAll('\\', '\\\\').replaceAll('%', '%%')}"`;

export function startsAtLogin(file: string): boolean {
  try {
    const text = fs.readFileSync(file, 'utf8');
    // The desktops' own settings turn an entry off with one of these and leave the file.
    return !/^(Hidden\s*=\s*true|X-GNOME-Autostart-enabled\s*=\s*false)\s*$/im.test(text);
  } catch {
    return false;
  }
}

export function setStartAtLogin(file: string, on: boolean, program: string): void {
  if (!on) return fs.rmSync(file, { force: true });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    ['[Desktop Entry]', 'Type=Application', 'Name=Masna', 'Comment=Starts Masna in the tray', `Exec=${quoted(program)} ${AT_LOGIN}`, 'Icon=masna-desktop', 'Terminal=false', ''].join('\n'),
  );
}
