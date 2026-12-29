'use client';

import { useEffect } from 'react';
import type { SetupWorkView } from '@api/types.ts';
import { useApi } from '../../useApi';

const active = (w: SetupWorkView | null) => w?.build?.status === 'running' || Boolean(w?.signIn && !['done', 'failed'].includes(w.signIn.status));

export interface SetupWork {
  work: SetupWorkView | null;
  reload: () => Promise<void>;
}

/** The setup work the engine does now. Live events say when to look; while something runs it also looks by itself. */
export function useSetupWork(): SetupWork {
  const { data, reload } = useApi<SetupWorkView>('/api/setup/work', { setup: true }, { keep: false });
  const on = active(data);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => void reload(), 2000);
    return () => clearInterval(t);
  }, [on, reload]);
  return { work: data, reload };
}
