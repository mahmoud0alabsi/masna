'use client';

// The off switch for the weekly rebuild of the agent images, in this computer's Engine and limits.

import { useState } from 'react';
import type { QueueView } from '@api/types.ts';
import { postAction } from '../lib/api';
import { useSession } from './LiveProvider';
import { useApi } from './useApi';
import { Row } from './ProjectConfig';

export function AgentUpdates({ editable }: { editable: boolean }) {
  const { session } = useSession();
  const { data, reload } = useApi<QueueView>('/api/queue', { jobs: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!data) return null;
  const on = data.agentUpdates;
  const flip = async () => {
    if (!session) return;
    setBusy(true);
    const r = await postAction('/api/factory/agent-updates', { on: !on }, session.csrf);
    setError(r.ok ? null : (r.error ?? 'Masna refused.'));
    await reload();
    setBusy(false);
  };
  return (
    <Row
      title="Update agent tools weekly"
      hint="Builds the agent images again, so Claude Code and Codex are current and their newest models appear. The image in use stays until the new one starts. New tool versions arrive without you checking them first."
      htmlFor="agent-updates"
    >
      <span className="flex items-center gap-2">
        <input id="agent-updates" type="checkbox" className="size-4" checked={on} disabled={!editable || busy} onChange={flip} />
        {error && <span role="alert" className="text-[13px] text-bad">{error}</span>}
      </span>
    </Row>
  );
}
