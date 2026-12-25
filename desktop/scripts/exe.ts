// npm run desktop:exe: puts the built Windows app in its installer, desktop/out/Masna-windows-x64.exe. The
// name has no version, so one link always gets the newest:
// github.com/mahmoud0alabsi/masna/releases/latest/download/Masna-windows-x64.exe
// Needs Inno Setup 6 (https://jrsoftware.org/isinfo.php); ISCC names its compiler when it is elsewhere.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { EXE } from '../src/updates.ts';

const desktop = path.join(import.meta.dirname, '..');
const app = path.join(desktop, 'out', 'Masna-win32-x64');
const { version } = JSON.parse(fs.readFileSync(path.join(desktop, '..', 'package.json'), 'utf8')) as { version: string };
const programs = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, path.join(process.env.LOCALAPPDATA ?? '', 'Programs')];
const compiler = [process.env.ISCC, ...programs.map((p) => p && path.join(p, 'Inno Setup 6', 'ISCC.exe'))].find((p) => p && fs.existsSync(p));

if (process.platform !== 'win32') fail('the installer can only be made on Windows');
if (!fs.existsSync(path.join(app, 'Masna.exe'))) fail(`there is no ${app} yet: run npm run desktop:build first`);
if (!compiler) fail('Inno Setup 6 is not installed: https://jrsoftware.org/isdl.php');

const out = path.join(desktop, 'out');
const r = spawnSync(compiler, ['/Qp', `/DVersion=${version}`, `/DApp=${app}`, `/O${out}`, `/F${path.basename(EXE, '.exe')}`, path.join(import.meta.dirname, 'installer.iss')], { stdio: 'inherit' });
if (r.status !== 0) fail('Inno Setup failed');
console.log(`\nMade ${path.join(out, EXE)}`);

function fail(why: string): never {
  console.error(`desktop exe: ${why}`);
  process.exit(1);
}
