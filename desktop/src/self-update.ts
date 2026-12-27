// Installing a new Masna over this one. The app downloads the release's own file, checks it against the
// SHA-256 GitHub gives for it, and then:
//   Mac      unpacks the app next to itself and swaps the two as it quits. It has no Apple signature, so
//            macOS has no updater for it. A file the app downloaded is not quarantined: no "Open Anyway".
//   Windows  runs the new installer silently; it closes this app and opens the new one.
//   Linux    installs the new .deb, which asks for the password.
// Everything here works without Electron; main.ts decides when.
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export type Way =
  | { kind: 'mac'; app: string }
  | { kind: 'windows' }
  | { kind: 'linux' };

/** What the old version is called while the new one proves it starts. */
export const oldApp = (app: string): string => path.join(path.dirname(app), '.Masna-old.app');
export const newApp = (app: string): string => path.join(path.dirname(app), '.Masna-new.app');
/** What the old copy is opened with when the new one did not start: put yourself back. */
export const ROLL_BACK = '--roll-back';
/** Opens Masna again after a silent install (installer.iss). */
export const WINDOWS_ARGS = ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/RELAUNCH=1'];
const LINUX_APP = '/opt/Masna/masna-desktop';
const PKEXEC = '/usr/bin/pkexec';

const writable = (dir: string): boolean => {
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * How this copy can replace itself, or null when it cannot: run from a clone, from the .dmg or the
 * folder it was downloaded to (macOS runs it read-only there), or somewhere this user may not write.
 */
export function updateWay(o: { platform: string; execPath: string; packaged: boolean; exists?: (p: string) => boolean; canWrite?: (dir: string) => boolean }): Way | null {
  if (!o.packaged) return null;
  const exists = o.exists ?? fs.existsSync;
  const canWrite = o.canWrite ?? writable;
  if (o.platform === 'darwin') {
    const app = /^(\/.+\.app)\/Contents\/MacOS\/[^/]+$/.exec(o.execPath)?.[1];
    // Only under its own name: that is where rollBackMac looks for it.
    if (!app || path.basename(app) !== 'Masna.app' || app.includes('/AppTranslocation/') || app.startsWith('/Volumes/')) return null;
    return canWrite(path.dirname(app)) && canWrite(app) ? { kind: 'mac', app } : null;
  }
  if (o.platform === 'win32') return exists(path.win32.join(path.win32.dirname(o.execPath), 'unins000.exe')) ? { kind: 'windows' } : null;
  return o.execPath === LINUX_APP && exists(PKEXEC) ? { kind: 'linux' } : null;
}

const sha256Of = async (file: string): Promise<string> => {
  const hash = createHash('sha256');
  for await (const part of fs.createReadStream(file)) hash.update(part as Buffer);
  return hash.digest('hex');
};

/** True when `file` is there and is exactly what GitHub has. */
export const matches = async (file: string, sha256: string): Promise<boolean> => fs.existsSync(file) && (await sha256Of(file)) === sha256;

const MAX_BYTES = 1024 ** 3;
/** Long enough for a slow line, and an end to a connection that says nothing more. */
const DOWNLOAD_MS = 30 * 60 * 1000;

/** Puts the release's file in `dir` and returns it. A copy that is there and right is not fetched again. */
export async function download(fetchFn: (url: string, init?: RequestInit) => Promise<Response>, r: { download: string; sha256: string }, dir: string): Promise<string> {
  const file = path.join(dir, path.posix.basename(new URL(r.download).pathname));
  if (await matches(file, r.sha256)) return file;
  fs.rmSync(dir, { recursive: true, force: true }); // an older version's
  fs.mkdirSync(dir, { recursive: true });
  const part = `${file}.part`;
  const res = await fetchFn(r.download, { signal: AbortSignal.timeout(DOWNLOAD_MS) });
  if (!res.ok || !res.body) throw new Error(`GitHub answered ${res.status}.`);
  const hash = createHash('sha256');
  const out = fs.openSync(part, 'w', 0o600);
  let size = 0;
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > MAX_BYTES) throw new Error('The download is far bigger than Masna is.');
      hash.update(chunk);
      fs.writeSync(out, chunk);
    }
  } finally {
    fs.closeSync(out);
  }
  if (hash.digest('hex') !== r.sha256) {
    fs.rmSync(part, { force: true });
    throw new Error('The download does not match the file GitHub has, so it was thrown away.');
  }
  fs.renameSync(part, file);
  return file;
}

export type Run = (cmd: string, args: string[]) => Promise<string>;

const runFor = (timeout: number): Run => (cmd, args) =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout }, (e, stdout, stderr) =>
      e ? reject(Object.assign(new Error(stderr.trim() || e.message), { code: e.code })) : resolve(stdout.trim()),
    );
  });
export const run: Run = runFor(5 * 60 * 1000);

/** Unpacks the .dmg's app next to the installed one, and checks it is whole and the version expected. */
export async function stageMac(o: { dmg: string; app: string; version: string; mount: string; run?: Run }): Promise<string> {
  const sh = o.run ?? run;
  const staged = newApp(o.app);
  fs.rmSync(staged, { recursive: true, force: true });
  await sh('/usr/bin/hdiutil', ['attach', o.dmg, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', o.mount]);
  try {
    // ditto keeps the app's signature and links as they are.
    await sh('/usr/bin/ditto', [path.join(o.mount, 'Masna.app'), staged]);
  } finally {
    await sh('/usr/bin/hdiutil', ['detach', o.mount, '-force']).catch(() => {});
  }
  try {
    await sh('/usr/bin/codesign', ['--verify', '--deep', '--strict', staged]);
    const plist = path.join(staged, 'Contents', 'Info.plist');
    const read = (key: string) => sh('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist]);
    if ((await read('CFBundleIdentifier')) !== 'io.github.mahmoud0alabsi.masna' || (await read('CFBundleShortVersionString')) !== o.version) {
      throw new Error(`The downloaded app is not Masna ${o.version}.`);
    }
  } catch (e) {
    fs.rmSync(staged, { recursive: true, force: true });
    throw e;
  }
  return staged;
}

/**
 * Puts the staged app where the running one is, keeping that one beside it. Two renames, done by the app
 * itself: macOS stops another program that changes an app ("App Management").
 */
export function swapMac(app: string, staged: string): void {
  const old = oldApp(app);
  fs.rmSync(old, { recursive: true, force: true });
  fs.renameSync(app, old);
  try {
    fs.renameSync(staged, app);
  } catch (e) {
    fs.renameSync(old, app);
    throw e;
  }
}

/** The old copy, opened because the new one did not start, puts itself back. Returns where it is now. */
export function rollBackMac(running: string): string | null {
  if (path.basename(running) !== '.Masna-old.app') return null;
  const app = path.join(path.dirname(running), 'Masna.app');
  const failed = newApp(app);
  fs.rmSync(failed, { recursive: true, force: true });
  if (fs.existsSync(app)) fs.renameSync(app, failed);
  fs.renameSync(running, app);
  return app;
}

// Waits for the app to be gone, then opens the new one. On a Mac it then watches for the new version to
// say it started; if it ends without saying so (at once, or after someone closes its error box), the old
// copy is opened to put itself back.
//   $1 the app's process  $2 the .app, or the program  $3 the file the new version writes  $4 the old copy
const WAIT = 'while kill -0 "$1" 2>/dev/null; do sleep 0.2; done';
export const MAC_WAITER = `${WAIT}
"\${MASNA_OPEN:-/usr/bin/open}" -n "$2"
i=0
while [ ! -f "$3" ]; do
  # Given a while to start; from then on, as long as it runs. comm is the program's whole path on a Mac.
  if [ $i -ge "\${MASNA_START_SECONDS:-60}" ]; then
    "\${MASNA_PS:-/bin/ps}" -axo comm= | grep -qF -- "$2/Contents/MacOS/" || break
  fi
  sleep 1
  i=$((i+1))
done
[ -f "$3" ] && exit 0
[ -d "$4" ] && "\${MASNA_OPEN:-/usr/bin/open}" -n "$4" --args ${ROLL_BACK}
`;
export const LINUX_WAITER = `${WAIT}\nexec "$2"`;

/** Starts a waiter that outlives this app. */
export function detach(script: string, args: string[], env: NodeJS.ProcessEnv = process.env): void {
  spawn('/bin/sh', ['-c', script, 'masna-update', ...args], { detached: true, stdio: 'ignore', env }).unref();
}

/** Installs the .deb with the person's password. False when they closed the password box. */
// No time limit: the password box waits for the person, and apt must not be given up on halfway.
export async function installDeb(deb: string, sh: Run = runFor(0)): Promise<boolean> {
  try {
    await sh(PKEXEC, ['/usr/bin/apt-get', 'install', '-y', deb]);
    return true;
  } catch (e) {
    if ((e as { code?: unknown }).code === 126) return false; // the box was dismissed
    throw e;
  }
}
