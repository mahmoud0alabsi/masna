// npm run desktop:dmg: puts the built Masna.app in desktop/out/Masna-mac-arm64.dmg, next to the
// Applications folder to drag it onto. The name has no version, so one link always gets the newest:
// github.com/mahmoud0alabsi/masna/releases/latest/download/Masna-mac-arm64.dmg
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const desktop = path.join(import.meta.dirname, '..');
const app = path.join(desktop, 'out', 'Masna-darwin-arm64', 'Masna.app');
const dmg = path.join(desktop, 'out', 'Masna-mac-arm64.dmg');

if (process.platform !== 'darwin') fail('a .dmg can only be made on a Mac');
if (!fs.existsSync(app)) fail('there is no Masna.app yet: run npm run desktop:build first');

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'masna-dmg-'));
try {
  // ditto keeps the app's signature and links as they are.
  run('ditto', [app, path.join(stage, 'Masna.app')]);
  fs.symlinkSync('/Applications', path.join(stage, 'Applications'));
  const text = 'If macOS blocks Masna.txt';
  fs.copyFileSync(path.join(desktop, 'assets', text), path.join(stage, text));
  fs.copyFileSync(path.join(desktop, 'assets', 'dmg.DS_Store'), path.join(stage, '.DS_Store'));
  // hdiutil now and then says "Resource busy" while something indexes the new disk; again works.
  for (let left = 3; ; left--) {
    if (run('hdiutil', ['create', '-volname', 'Masna', '-srcfolder', stage, '-fs', 'HFS+', '-format', 'ULMO', '-ov', dmg], left > 1)) break;
    spawnSync('sleep', ['5']);
  }
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
console.log(`\nMade ${dmg} (${Math.round(fs.statSync(dmg).size / 1e6)} MB)`);

function run(cmd: string, args: string[], mayFail = false): boolean {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  const ok = spawnSync(cmd, args, { stdio: 'inherit' }).status === 0;
  if (!ok && !mayFail) throw new Error(`${cmd} failed`);
  return ok;
}

function fail(message: string): never {
  console.error(`desktop dmg: ${message}`);
  process.exit(1);
}
