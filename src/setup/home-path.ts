// In Masna's Docker image, `docker run -v <path>:/work` is read by the host's Docker on the host. So the
// factory home must be at the same path inside Masna's container and on the host. This checks it by
// writing a marker file and asking a throwaway container, started through the same Docker, to find it.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Exec } from '../agents/runner.ts';
import { PROBE_IMAGE } from '../container.ts';

/** True: Docker sees the home at the same path. False: it does not. Null: Docker could not be asked. */
export async function homeShared(home: string, exec: Exec): Promise<boolean | null> {
  const marker = `.masna-path-check-${crypto.randomBytes(4).toString('hex')}`;
  const file = path.join(home, marker);
  try {
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(file, 'masna');
  } catch {
    return null;
  }
  try {
    const r = await exec('docker', ['run', '--rm', '--network', 'none', '-v', `${home}:/masna-home:ro`, PROBE_IMAGE, 'test', '-f', `/masna-home/${marker}`], { timeoutMs: 120_000 });
    if (r.code === 0) return true;
    if (r.code === 1) return false;
    return null;
  } finally {
    fs.rmSync(file, { force: true });
  }
}
