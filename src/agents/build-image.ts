// Building the images the coding agents run in, shared by `masna agent build-image` and the
// dashboard's Get started card: one image per stack or base image in use.

import { agentSettings, type FactoryConfig } from '../config.ts';
import { buildStep } from '../progress.ts';
import type { Exec } from './runner.ts';
import { agentDockerfile, agentImageTag, DEFAULT_STACK, type ImageSource } from './stacks.ts';

export interface WantedImage {
  tag: string;
  src: ImageSource;
  /** The projects that use it; empty when no project has the pipeline on yet (the default stack). */
  projects: string[];
}

/** What to build now. Images named by hand (agent.image) are the owner's to build. */
export function wantedImages(cfg: Pick<FactoryConfig, 'projects'>): { images: WantedImage[]; byHand: { project: string; image: string }[] } {
  const piped = cfg.projects.filter((p) => p.pipeline);
  const wanted = new Map<string, WantedImage>();
  const byHand: { project: string; image: string }[] = [];
  if (!piped.length) {
    const src: ImageSource = { stack: DEFAULT_STACK };
    wanted.set(agentImageTag(src), { tag: agentImageTag(src), src, projects: [] });
  }
  for (const p of piped) {
    if (p.agent?.image) {
      byHand.push({ project: p.id, image: p.agent.image });
      continue;
    }
    const a = agentSettings(p);
    const w = wanted.get(a.image) ?? { tag: a.image, src: a.baseImage ? { baseImage: a.baseImage } : { stack: a.stack }, projects: [] };
    w.projects.push(p.id);
    wanted.set(a.image, w);
  }
  return { images: [...wanted.values()], byHand };
}

const BUILD_TIMEOUT_MS = 30 * 60_000;
const TAIL = 2000;

/** Builds one image. Null when it worked, otherwise the end of what Docker printed. */
export async function buildImage(exec: Exec, w: WantedImage, o: { onStep?: (step: string) => void; signal?: AbortSignal; tag?: string; fresh?: boolean } = {}): Promise<string | null> {
  let last = '';
  // `fresh` reuses no layer and asks for the base image again: what an update is.
  const r = await exec('docker', ['build', ...(o.fresh ? ['--no-cache', '--pull'] : []), '-t', o.tag ?? w.tag, '-'], {
    input: agentDockerfile(w.src),
    timeoutMs: BUILD_TIMEOUT_MS,
    signal: o.signal,
    onOutput: (chunk) => {
      const step = buildStep(chunk);
      if (step && step !== last) o.onStep?.((last = step));
    },
  });
  if (r.code === 0) return null;
  const tail = (r.stderr || r.stdout).slice(-TAIL).trim();
  return r.timedOut ? `${tail}\nStopped after ${BUILD_TIMEOUT_MS / 60_000} minutes.`.trim() : tail || `docker build stopped (exit ${r.code}).`;
}
