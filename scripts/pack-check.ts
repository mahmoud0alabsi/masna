// npm run pack:check [masna-dev-cli-X.Y.Z.tgz]
// Checks the npm package the way a user gets it: the tarball holds what `masna` needs and nothing it
// must not (tests, state, secrets), then a throwaway global install runs `masna --version` and
// `masna doctor --json`. Without a tarball it runs `npm pack` first. CI runs it before publishing.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { name: string; version: string };

export const REQUIRED = ['package.json', 'bin/masna', 'dist/cli.js', 'dist/proof/capture.mjs', 'dashboard/out/index.html', 'dashboard/out/example/answers.json', 'examples/policy.yml', `releases/${pkg.version}.md`, 'LICENSE', 'README.md'];
const FORBIDDEN = [/^src\//, /^test\//, /^docs\//, /^site\//, /^scripts\//, /^releases\/next\.md$/, /^dashboard\/(?!out\/)/, /(^|\/)\.masna\//, /(^|\/)\.env$/, /\.pem$/, /\.db(-|$)/, /node_modules\//];
const MAX_BYTES = 8 * 1024 * 1024;

function fail(message: string): never {
  console.error(`pack:check: ${message}`);
  process.exit(1);
}

let tarball = process.argv[2];
if (!tarball) {
  if (spawnSync('npm', ['pack'], { cwd: root, stdio: ['ignore', 2, 2] }).status !== 0) fail('npm pack failed');
  tarball = path.join(root, `${pkg.name.replace(/^@/, '').replace('/', '-')}-${pkg.version}.tgz`);
}
tarball = path.resolve(tarball);

const files = execFileSync('tar', ['tzf', tarball], { encoding: 'utf8' })
  .split('\n')
  .filter(Boolean)
  .map((f) => f.replace(/^package\//, ''));
for (const f of REQUIRED) if (!files.includes(f)) fail(`${f} is missing from ${path.basename(tarball)}`);
const bad = files.filter((f) => FORBIDDEN.some((re) => re.test(f)));
if (bad.length) fail(`these must not ship:\n  ${bad.slice(0, 20).join('\n  ')}`);
const bytes = fs.statSync(tarball).size;
if (bytes > MAX_BYTES) fail(`${path.basename(tarball)} is ${(bytes / 1e6).toFixed(1)} MB; the limit is ${MAX_BYTES / 1e6} MB`);
console.log(`pack:check: ${files.length} files, ${(bytes / 1e6).toFixed(2)} MB`);

// A throwaway global install, as `npm i -g @masna-dev/cli` would do it.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'masna-pack-'));
try {
  const prefix = path.join(tmp, 'prefix');
  const install = spawnSync('npm', ['install', '-g', '--prefix', prefix, '--no-audit', '--no-fund', tarball], { stdio: 'inherit' });
  if (install.status !== 0) fail('npm install -g of the tarball failed');
  const bin = process.platform === 'win32' ? path.join(prefix, 'masna.cmd') : path.join(prefix, 'bin', 'masna');
  const env = { ...process.env, MASNA_HOME: path.join(tmp, 'home'), MASNA_NO_UPDATE_CHECK: '1' };
  const version = execFileSync(bin, ['--version'], { encoding: 'utf8', env, cwd: tmp }).trim();
  if (version !== `masna ${pkg.version}`) fail(`masna --version said "${version}", expected "masna ${pkg.version}"`);
  const doctor = spawnSync(bin, ['doctor', '--json'], { encoding: 'utf8', env, cwd: tmp });
  let report: { checks?: unknown[] };
  try {
    report = JSON.parse(doctor.stdout);
  } catch {
    fail(`masna doctor --json did not print JSON:\n${doctor.stdout}\n${doctor.stderr}`);
  }
  if (!Array.isArray(report.checks) || !report.checks.length) fail('masna doctor --json listed no checks');
  console.log(`pack:check: installed ${pkg.name}@${pkg.version}; masna --version and masna doctor --json work`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
