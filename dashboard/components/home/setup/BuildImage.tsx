'use client';

import type { ImageBuildView } from '@api/types.ts';
import { buildLabel, since } from '../../../lib/setup';
import { Button } from '../../ui/button';
import { useNow } from '../../useNow';
import { BOX, DockerLog, Problem, Spinner, useSend } from './shared';
import type { SetupWork } from './useSetupWork';

export function BuildProgress({ build }: { build: ImageBuildView }) {
  const now = useNow(1000);
  const { title, detail } = buildLabel(build);
  return (
    // As wide as the place it is in and no wider: the step is one long command, cut at the end.
    <div className={`${BOX} w-full max-w-full gap-1`}>
      <p role="status" className="flex items-center gap-2 text-[13px] font-medium">
        <Spinner />
        {title}
      </p>
      {detail && <p className="code truncate text-xs text-dim" title={detail}>{detail}</p>}
      <p className="text-xs text-dim">{since(build.startedAt, now)} so far. The first build takes a few minutes; you can leave this page.</p>
    </div>
  );
}

/** Builds the image the agents run in, and shows Docker's own words when it fails. */
export function BuildImage({ work, reload, main = false }: SetupWork & { /** The page's next action: drawn as the main button. */ main?: boolean }) {
  const { busy, error, send } = useSend(reload);
  const build = work?.build ?? null;
  if (build?.status === 'running') return <BuildProgress build={build} />;
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <Button type="button" variant={main ? 'default' : 'outline'} disabled={busy || !work} onClick={() => void send('/api/setup/build-image')}>
        {busy && <Spinner />}
        {build?.status === 'failed' ? 'Build again' : 'Build the image'}
      </Button>
      {error && <Problem>{error}</Problem>}
      {!error && build?.status === 'failed' && (
        <div className="flex w-full min-w-0 flex-col gap-1.5">
          <Problem>{build.error}</Problem>
          {build.log && <DockerLog text={build.log} />}
        </div>
      )}
    </div>
  );
}
