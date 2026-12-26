'use client';

// The off switch for the weekly rebuild of the agent images, in Settings under Queue and limits.

import { useState } from 'react';
import type { QueueView } from '@api/types.ts';
import { postAction } from '../lib/api';
import { useSession } from './LiveProvider';
import { SettingRow, Switch } from './settings/parts';

export function AgentUpdates({ data, reload, editable }: { data: QueueView; reload: () => void | Promise<void>; editable: boolean }) {
  const { session } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
    <SettingRow
      label="Update agent tools weekly"
      hint="Builds the agent images again, so Claude Code and Codex are current and their newest models appear. The image in use stays until the new one starts. New tool versions arrive without you checking them first."
      htmlFor="agent-updates"
    >
      <span className="flex items-center gap-2">
        {error && (
          <span role="alert" className="text-bad">
            {error}
          </span>
        )}
        <Switch id="agent-updates" label="Update agent tools weekly" on={on} onChange={() => void flip()} disabled={!editable || busy} />
      </span>
    </SettingRow>
  );
}
