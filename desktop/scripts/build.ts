// npm run desktop:build: makes Masna.app (on Windows and Linux: a folder with the program) in desktop/out/.
//   --run            opens it from the build folder instead (quicker, no .app)
//   --skip-engine    keeps the engine and dashboard of the last build
//   --platform P --arch A   default: this Linux machine's own, x64 on Windows, arm64 on a Mac
// The engine is exactly what the npm package ships, with its production dependencies next to it.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { packager } from '@electron/packager';

const desktop = path.join(import.meta.dirname, '..');
const root = path.join(desktop, '..');
const build = path.join(desktop, 'build');
const appDir = path.join(build, 'app');
const engineDir = path.join(build, 'engine');
const { platform: here } = process;
const { values } = parseArgs({
  options: {
    run: { type: 'boolean', default: false },
    'skip-engine': { type: 'boolean', default: false },
    platform: { type: 'string', default: here === 'linux' || here === 'win32' ? here : 'darwin' },
    arch: { type: 'string', default: here === 'linux' ? process.arch : here === 'win32' ? 'x64' : 'arm64' },
  },
});
const { version, name } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string; name: string };

function run(cmd: string, args: string[], cwd = desktop): void {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  // On Windows npm and npx are scripts, which only a shell starts.
  const shell = here === 'win32' && (cmd === 'npm' || cmd === 'npx');
  if (spawnSync(cmd, args, { cwd, stdio: 'inherit', shell }).status !== 0) {
    console.error(`desktop build: ${cmd} failed`);
    process.exit(1);
  }
}

if (!values['skip-engine'] || !fs.existsSync(engineDir)) {
  fs.rmSync(engineDir, { recursive: true, force: true });
  fs.mkdirSync(engineDir, { recursive: true });
  run('npm', ['pack', '--pack-destination', path.relative(root, build)], root); // builds the engine and the dashboard first
  const tarball = `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`;
  run('tar', ['xzf', path.join('..', tarball), '--strip-components', '1'], engineDir);
  fs.rmSync(path.join(build, tarball));
  // The versions in the repo's lockfile, as in the Docker image.
  fs.copyFileSync(path.join(root, 'package-lock.json'), path.join(engineDir, 'package-lock.json'));
  fs.copyFileSync(path.join(root, 'dashboard', 'package.json'), path.join(engineDir, 'dashboard', 'package.json'));
  run('npm', ['ci', '--omit=dev', '--workspaces=false', '--ignore-scripts', '--no-bin-links', '--no-audit', '--no-fund'], engineDir);
  fs.rmSync(path.join(engineDir, 'package-lock.json'));
  fs.rmSync(path.join(engineDir, 'dashboard', 'package.json'));
}

fs.rmSync(appDir, { recursive: true, force: true });
run('npx', ['tsc', '-p', 'tsconfig.build.json']);
const own = JSON.parse(fs.readFileSync(path.join(desktop, 'package.json'), 'utf8')) as Record<string, unknown>;
const { scripts: _scripts, devDependencies: _dev, ...shipped } = own;
// desktopName: the entry in the applications menu that a Linux desktop matches the window to (deb.ts makes it).
fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ ...shipped, version, desktopName: 'masna-desktop.desktop' }, null, 2));

const assets: Record<string, string[]> = {
  darwin: ['trayTemplate.png', 'trayTemplate@2x.png'],
  linux: ['tray.png', 'tray-needs.png', 'icon.png'],
  win32: ['tray.ico', 'tray-needs.ico', 'icon.ico'],
};
for (const f of assets[values.platform] ?? []) {
  fs.cpSync(path.join(desktop, 'assets', f), path.join(appDir, 'assets', f));
}

if (values.run) {
  run('npx', ['electron', path.relative(desktop, appDir)]);
} else {
  const [out] = await packager({
    dir: appDir,
    out: path.join(desktop, 'out'),
    overwrite: true,
    platform: values.platform as 'darwin',
    arch: values.arch as 'arm64',
    electronVersion: (own.devDependencies as { electron: string }).electron,
    name: 'Masna',
    ...(values.platform === 'linux' ? { executableName: 'masna-desktop' } : {}), // `masna` is the npm package's command
    appVersion: version,
    buildVersion: version,
    // How macOS recognises the app (permissions, settings, updates). Never change it after the launch.
    appBundleId: 'io.github.mahmoud0alabsi.masna',
    appCategoryType: 'public.app-category.developer-tools',
    appCopyright: 'Copyright © 2026 Mahmoud Alabsi. AGPL-3.0-only.',
    icon: path.join(desktop, 'assets', values.platform === 'win32' ? 'icon.ico' : 'icon.icns'),
    // The name in Windows' notifications and Task Manager.
    win32metadata: { CompanyName: 'Mahmoud Alabsi', FileDescription: 'Masna' },
    // Masna checks for work with no window open; App Nap would slow that down.
    extendInfo: { LSAppNapIsDisabled: true },
    asar: true,
    prune: false,
    extraResource: [engineDir, path.join(root, 'LICENSE')],
  });
  if (!out) throw new Error('nothing was packaged');
  if (values.platform === 'darwin') {
    const bundle = path.join(out, 'Masna.app');
    // The packager turns a link in the engine into one to this build folder, which other Macs do not
    // have and codesign refuses. npm makes such links for commands (node_modules/.bin); nothing here runs them.
    const engine = path.join(bundle, 'Contents', 'Resources', 'engine');
    const link = fs.readdirSync(engine, { recursive: true, withFileTypes: true }).find((f) => f.isSymbolicLink());
    if (link) throw new Error(`the engine in the app holds a link: ${path.join(link.parentPath, link.name)}`);
    // No Apple certificate yet. Apple silicon still wants a valid seal: without this ad-hoc one a
    // downloaded copy is called "damaged" and cannot be opened at all.
    if (process.platform === 'darwin') run('codesign', ['--force', '--deep', '--sign', '-', bundle]);
    else console.warn('desktop build: not on a Mac, so the app has no ad-hoc signature and will not open on Apple silicon');
    console.log(`\nMade ${bundle}`);
  } else console.log(`\nMade ${out}`);
}
