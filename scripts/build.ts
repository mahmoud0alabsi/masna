// npm run build: what the npm package ships. `npm pack` and `npm publish` run it (prepack).
//  1. src/ compiled to plain JavaScript in dist/ (Node does not run .ts files inside node_modules),
//     with the .mjs helpers copied next to it;
//  2. the dashboard's static export in dashboard/out/.
// Development and the Docker image keep running src/ directly and never need dist/.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const run = (cmd: string, args: string[]) => {
  console.error(`$ ${cmd} ${args.join(' ')}`);
  // Everything goes to stderr, so `npm pack --json` prints only its JSON on stdout.
  const r = spawnSync(cmd, args, { cwd: root, stdio: ['ignore', 2, 2], shell: process.platform === 'win32' });
  if (r.status !== 0) {
    console.error(`build: ${cmd} ${args.join(' ')} failed`);
    process.exit(r.status ?? 1);
  }
};

fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true });
run('npx', ['tsc', '-p', 'tsconfig.build.json']);
for (const file of fs.readdirSync(path.join(root, 'src'), { recursive: true, encoding: 'utf8' })) {
  if (!file.endsWith('.mjs')) continue;
  fs.mkdirSync(path.dirname(path.join(root, 'dist', file)), { recursive: true });
  fs.copyFileSync(path.join(root, 'src', file), path.join(root, 'dist', file));
}
if (process.env.MASNA_SKIP_DASHBOARD !== '1') run('npm', ['run', 'dashboard:build']);
console.error('build: dist/ and dashboard/out/ are ready');
