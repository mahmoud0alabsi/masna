// Once a week the agents' images are built again from scratch, so Claude Code and Codex are current and
// their newest models appear. The new image replaces the old one only after its tools have started;
// any failure leaves the old one in use. `agent_updates: off` in masna.yml turns this off.

import fs from 'node:fs';
import path from 'node:path';
import type { FactoryConfig } from '../config.ts';
import { buildImage, wantedImages, type WantedImage } from './build-image.ts';
import type { Exec } from './runner.ts';

const DAY = 24 * 60 * 60_000;
export const UPDATE_EVERY_MS = 7 * DAY;
/** A build that failed is not tried again for this long. */
const RETRY_MS = DAY;
const VERSIONS = 'claude --version && codex --version && opencode --version';

interface State {
  /** When each image was last tried. */
  tried: Record<string, string>;
}

export class ImageUpdater {
  private exec: Exec;
  private cfg: () => Pick<FactoryConfig, 'projects' | 'home' | 'agentUpdates'>;
  private busy: () => boolean;
  private log: (m: string) => void;
  private now: () => number;
  private running = false;

  constructor(o: { exec: Exec; cfg: () => Pick<FactoryConfig, 'projects' | 'home' | 'agentUpdates'>; busy: () => boolean; log?: (m: string) => void; now?: () => number }) {
    this.exec = o.exec;
    this.cfg = o.cfg;
    this.busy = o.busy;
    this.log = o.log ?? console.error;
    this.now = o.now ?? Date.now;
  }

  private file(): string {
    return path.join(this.cfg().home, 'agent-updates.json');
  }

  private state(): State {
    try {
      return { tried: {}, ...JSON.parse(fs.readFileSync(this.file(), 'utf8')) };
    } catch {
      return { tried: {} };
    }
  }

  /** The image's id and when it was built; null when it is not built (that is `build-image`'s job). */
  private async inspect(image: string): Promise<{ id: string; created: number } | null> {
    const r = await this.exec('docker', ['image', 'inspect', '-f', '{{.Id}} {{.Created}}', image], { timeoutMs: 15_000 });
    const [id, created] = r.stdout.trim().split(' ');
    return r.code === 0 && id ? { id, created: Date.parse(created) || 0 } : null;
  }

  /** Rebuilds the images older than a week, one at a time, while no agent is running. */
  async tick(): Promise<void> {
    if (this.running || this.cfg().agentUpdates === false) return;
    this.running = true;
    try {
      for (const w of wantedImages(this.cfg()).images) {
        if (this.busy()) return;
        const old = await this.inspect(w.tag);
        if (!old || this.now() - old.created < UPDATE_EVERY_MS) continue;
        const state = this.state();
        if (this.now() - Date.parse(state.tried[w.tag] ?? '1970-01-01') < RETRY_MS) continue;
        fs.writeFileSync(this.file(), JSON.stringify({ tried: { ...state.tried, [w.tag]: new Date(this.now()).toISOString() } }));
        await this.update(w, old.id);
      }
    } finally {
      this.running = false;
    }
  }

  private async update(w: WantedImage, oldId: string): Promise<void> {
    const next = `${w.tag}-next`;
    this.log(`agent tools: building ${w.tag} again for this week's versions`);
    const failed = await buildImage(this.exec, w, { tag: next, fresh: true });
    if (failed) return this.log(`agent tools: the update did not build, so the image in use stays. ${failed}`);
    const check = await this.exec('docker', ['run', '--rm', '--network', 'none', next, 'sh', '-c', VERSIONS], { timeoutMs: 60_000 });
    if (check.code === 0) {
      await this.exec('docker', ['tag', next, w.tag], { timeoutMs: 15_000 });
      this.log(`agent tools: updated to ${check.stdout.trim().split('\n').join(', ')}`);
    } else this.log(`agent tools: the new image's tools did not start, so the image in use stays. ${check.stderr.slice(-500)}`);
    await this.exec('docker', ['rmi', next], { timeoutMs: 30_000 });
    // Docker refuses while a container still uses the old one; it is then left for later.
    if (check.code === 0) await this.exec('docker', ['rmi', oldId], { timeoutMs: 30_000 });
  }
}
