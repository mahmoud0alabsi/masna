// npm run desktop:check: opens the app from the .dmg (on Windows and Linux: the installed one) on an empty
// Masna folder, waits until its engine answers, quits it, and checks that nothing keeps running. Touches
// neither your Masna nor its settings.
// From the .dmg it also updates the copy from that .dmg, as the app updates itself, and opens the result.
// MASNA_CHECK_PICTURE=file.png keeps a picture of the screen with the app on it (Windows).
//   node desktop/scripts/check.ts [Masna-mac-arm64.dmg | the app's program] [arguments for the app]
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { askHealth, homeId } from '../src/find-engine.ts';
import { stageMac, swapMac } from '../src/self-update.ts';

const [given, ...args] = process.argv.slice(2);
const windows = process.platform === 'win32';
const usual = windows
  ? path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Masna', 'Masna.exe')
  : process.platform === 'linux'
    ? '/opt/Masna/masna-desktop'
    : path.join(import.meta.dirname, '..', 'out', 'Masna-mac-arm64.dmg');
const target = path.resolve(given ?? usual);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'masna-check-'));
const home = path.join(tmp, 'home', '.masna');
fs.mkdirSync(home, { recursive: true });

function run(cmd: string, a: string[]): void {
  const r = spawnSync(cmd, a, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd} ${a.join(' ')} failed: ${r.stderr || r.stdout}`);
}

/** Copies the app out of the .dmg, as dragging it to Applications does, and returns its program. */
function install(dmg: string): string {
  const disk = path.join(tmp, 'disk');
  run('hdiutil', ['attach', dmg, '-nobrowse', '-readonly', '-mountpoint', disk]);
  try {
    if (fs.readlinkSync(path.join(disk, 'Applications')) !== '/Applications') throw new Error('the .dmg has no Applications folder');
    run('ditto', [path.join(disk, 'Masna.app'), path.join(tmp, 'Masna.app')]);
  } finally {
    run('hdiutil', ['detach', disk, '-force']);
  }
  run('codesign', ['--verify', '--deep', '--strict', path.join(tmp, 'Masna.app')]);
  return path.join(tmp, 'Masna.app', 'Contents', 'MacOS', 'Masna');
}

function takePicture(file: string): void {
  run('powershell', [
    '-NoProfile',
    '-Command',
    `Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$all = [System.Windows.Forms.SystemInformation]::VirtualScreen
$b = New-Object System.Drawing.Bitmap $all.Width, $all.Height
[System.Drawing.Graphics]::FromImage($b).CopyFromScreen($all.Location, [System.Drawing.Point]::Empty, $all.Size)
$b.Save('${file.replaceAll("'", "''")}')`,
  ]);
}

async function until(what: string, ms: number, ok: () => Promise<boolean> | boolean): Promise<void> {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error(`${what} (waited ${ms / 1000} s)`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

function port(): number | null {
  try {
    return (JSON.parse(fs.readFileSync(path.join(home, 'serve.json'), 'utf8')) as { port: number }).port;
  } catch {
    return null;
  }
}

let output = '';
let child: ReturnType<typeof spawn> | undefined;
try {
  const program = target.endsWith('.dmg') ? install(target) : target;
  if (target.endsWith('.dmg')) {
    const app = path.join(tmp, 'Masna.app');
    const { version } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'package.json'), 'utf8')) as { version: string };
    swapMac(app, await stageMac({ dmg: target, app, version, mount: path.join(tmp, 'update-disk') }));
    console.log('Updated the copy from the .dmg.');
  }
  const all = [`--user-data-dir=${path.join(tmp, 'app')}`, ...args];
  // What Finder gives an app, not this terminal's PATH.
  const env = { ...process.env, ...(windows ? {} : { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' }), MASNA_HOME: home, MASNA_NO_UPDATE_CHECK: '1' };
  const app = (child = spawn(program, all, { env }));
  for (const s of [app.stdout, app.stderr]) s!.on('data', (d) => (output += d));
  let gone = false;
  app.once('exit', () => (gone = true));
  app.once('error', (e) => {
    output += e.message;
    gone = true;
  });
  await until('the engine never answered', 60_000, async () => {
    if (gone) throw new Error('the app ended by itself');
    const p = port();
    return p !== null && (await askHealth(p))?.home === homeId(home);
  });
  const p = port()!;
  if (!fs.existsSync(path.join(home, 'masna.yml'))) throw new Error('the first start made no masna.yml');
  console.log(`The app started its engine on port ${p}.`);
  await new Promise((r) => setTimeout(r, 5000)); // long enough for its window to come up, or to bring it down
  if (gone) throw new Error('the app ended by itself once its engine ran');
  if (windows && process.env.MASNA_CHECK_PICTURE) takePicture(path.resolve(process.env.MASNA_CHECK_PICTURE));
  // Windows has no SIGTERM: there its installer asks the running app to quit like this.
  if (windows) run(program, [...all, '--quit']);
  else app.kill('SIGTERM');
  await until('the app did not quit', 20_000, () => gone);
  if (await askHealth(p)) throw new Error('the engine still runs after the app quit');
  if (port() !== null) throw new Error('the engine was cut off: it left its serve.json behind');
  console.log('It quit, and stopped its engine.');
} catch (e) {
  child?.kill('SIGKILL');
  console.error(`desktop check: ${(e as Error).message}\n${output.slice(-3000)}`);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
