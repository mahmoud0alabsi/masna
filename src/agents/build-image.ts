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

const building = new Map<string, Promise<string | null>>();

/**
 * Builds one of Masna's images when a run needs it and it is not on this computer, which is what an
 * update of Masna leaves behind: a changed Dockerfile has a new tag. One build however many runs ask.
 * Null when the image is there, or is not Masna's to build; otherwise why the run cannot start.
 */
export async function ensureImage(exec: Exec, cfg: Pick<FactoryConfig, 'projects'>, image: string, log: (m: string) => void = console.error): Promise<string | null> {
  const w = wantedImages(cfg).images.find((x) => x.tag === image);
  if (!w || (await exec('docker', ['image', 'inspect', image], { timeoutMs: 15_000 })).code === 0) return null;
  let build = building.get(image);
  if (!build) {
    log(`agent image ${image} is not built yet: building it now, which takes a few minutes`);
    build = buildImage(exec, w).finally(() => building.delete(image));
    building.set(image, build);
  }
  const failed = await build;
  return failed ? `The agents' image could not be built. Run "masna agent build-image" to try again.\n${failed.slice(-600)}` : null;
}
