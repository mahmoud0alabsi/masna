// npm run desktop:deb: puts the built Linux app in desktop/out/Masna-linux-<x64|arm64>.deb, for Ubuntu,
// Debian, Linux Mint and others that use .deb files. The name has no version, so one link always gets
// the newest: github.com/mahmoud0alabsi/masna/releases/latest/download/Masna-linux-x64.deb
//   --arch A   default: this machine's
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { debFor } from '../src/updates.ts';

const { arch } = parseArgs({ options: { arch: { type: 'string', default: process.arch } } }).values;
const desktop = path.join(import.meta.dirname, '..');
const root = path.join(desktop, '..');
const app = path.join(desktop, 'out', `Masna-linux-${arch}`);
const deb = path.join(desktop, 'out', debFor(arch));
const debianArch = { x64: 'amd64', arm64: 'arm64' }[arch];
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string };

if (process.platform !== 'linux') fail('a .deb can only be made on Linux');
if (!debianArch) fail(`no .deb for ${arch}: x64 or arm64`);
if (!fs.existsSync(path.join(app, 'masna-desktop'))) fail(`there is no ${app} yet: run npm run desktop:build first`);

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'masna-deb-'));
/** Writes one file of the package. */
const put = (file: string, text: string, mode = 0o644): void => {
  fs.mkdirSync(path.dirname(path.join(stage, file)), { recursive: true });
  fs.writeFileSync(path.join(stage, file), text);
  fs.chmodSync(path.join(stage, file), mode);
};

try {
  fs.chmodSync(stage, 0o755);
  fs.cpSync(app, path.join(stage, 'opt', 'Masna'), { recursive: true, verbatimSymlinks: true });
  run('chmod', ['-R', 'u=rwX,go=rX', path.join(stage, 'opt')]);
  // Chromium's own sandbox helper, for systems that do not let an ordinary program make its sandbox. It
  // only works owned by root and setuid, as in Chrome's own package.
  fs.chmodSync(path.join(stage, 'opt', 'Masna', 'chrome-sandbox'), 0o4755);

  put(
    'usr/share/applications/masna-desktop.desktop',
    `[Desktop Entry]
Type=Application
Name=Masna
Comment=Plans, builds, tests and reviews code changes with agents
Exec=/opt/Masna/masna-desktop
Icon=masna-desktop
Terminal=false
Categories=Development;
StartupWMClass=masna-desktop
`,
  );
  put('usr/share/icons/hicolor/scalable/apps/masna-desktop.svg', fs.readFileSync(path.join(root, 'dashboard', 'public', 'brand', 'icon.svg'), 'utf8'));
  put('usr/share/doc/masna-desktop/copyright', `Masna, copyright 2026 Mahmoud Alabsi. License: AGPL-3.0-only.\nSource: https://github.com/mahmoud0alabsi/masna\nThe full license: /opt/Masna/resources/LICENSE\nChromium's licenses: /opt/Masna/LICENSES.chromium.html\n`);

  // Ubuntu 23.10 and newer let a program make its sandbox only when an AppArmor profile says so. Older
  // systems cannot read this profile, and a file they cannot read in /etc/apparmor.d breaks the others
  // there, so postinst copies it only where it works.
  put(
    'opt/Masna/resources/apparmor-profile',
    `abi <abi/4.0>,
include <tunables/global>

profile masna-desktop "/opt/Masna/masna-desktop" flags=(unconfined) {
  userns,

  include if exists <local/masna-desktop>
}
`,
  );
  put(
    'DEBIAN/postinst',
    `#!/bin/sh
set -e
profile=/opt/Masna/resources/apparmor-profile
if [ "$1" = configure ] && command -v apparmor_parser >/dev/null 2>&1; then
  if apparmor_parser --skip-kernel-load --skip-cache "$profile" >/dev/null 2>&1; then
    mkdir -p /etc/apparmor.d
    cp "$profile" /etc/apparmor.d/masna-desktop
    apparmor_parser --replace --write-cache --skip-read-cache /etc/apparmor.d/masna-desktop >/dev/null 2>&1 || true
  fi
fi
`,
    0o755,
  );
  put(
    'DEBIAN/postrm',
    `#!/bin/sh
set -e
if [ "$1" = remove ] || [ "$1" = purge ]; then
  if [ -f /etc/apparmor.d/masna-desktop ]; then
    if command -v apparmor_parser >/dev/null 2>&1; then
      apparmor_parser --remove /etc/apparmor.d/masna-desktop >/dev/null 2>&1 || true
    fi
    rm -f /etc/apparmor.d/masna-desktop
  fi
fi
`,
    0o755,
  );
  const kb = Math.ceil(Number(spawnSync('du', ['-sk', stage], { encoding: 'utf8' }).stdout.split('\t')[0]));
  // Libraries: what the program links to. "a | b": Ubuntu 24.04 and Debian 13 renamed some to *t64.
  put(
    'DEBIAN/control',
    `Package: masna-desktop
Version: ${version}
Architecture: ${debianArch}
Maintainer: Mahmoud Alabsi <44245032+mahmoud0alabsi@users.noreply.github.com>
Installed-Size: ${kb}
Depends: git, xdg-utils, libasound2t64 | libasound2, libatk-bridge2.0-0t64 | libatk-bridge2.0-0, libatk1.0-0t64 | libatk1.0-0, libatspi2.0-0t64 | libatspi2.0-0, libc6 (>= 2.28), libcairo2, libcups2t64 | libcups2, libdbus-1-3, libexpat1, libgbm1, libglib2.0-0t64 | libglib2.0-0, libgtk-3-0t64 | libgtk-3-0, libnspr4, libnss3, libpango-1.0-0, libudev1, libx11-6, libxcb1, libxcomposite1, libxdamage1, libxext6, libxfixes3, libxkbcommon0, libxrandr2
Recommends: libnotify4
Suggests: docker.io | docker-ce | docker-desktop
Section: devel
Priority: optional
Homepage: https://mahmoud0alabsi.github.io/masna
Description: Masna, with its dashboard in a window of its own
 Masna plans, builds, tests and reviews each change on your own machine, then
 sorts every pull request by the risk rules in your repo.
 .
 It needs Docker, which its agents run in.
`,
  );
  run('dpkg-deb', ['--root-owner-group', '-Zxz', '--build', stage, deb]);
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
console.log(`\nMade ${deb} (${Math.round(fs.statSync(deb).size / 1e6)} MB)`);

function run(cmd: string, args: string[]): void {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  if (spawnSync(cmd, args, { stdio: 'inherit' }).status !== 0) throw new Error(`${cmd} failed`);
}

function fail(message: string): never {
  console.error(`desktop deb: ${message}`);
  process.exit(1);
}
