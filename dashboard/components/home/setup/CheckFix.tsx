'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import type { SetupCheck } from '@api/types.ts';
import { checkText, setupAction } from '../../../lib/setup';
import { ApproverForm } from './ApproverForm';
import { BuildImage } from './BuildImage';
import { ClaudeSignIn } from './ClaudeSignIn';
import { CopyCommand } from './CopyCommand';
import { KeyForm } from './KeyForm';
import { PipelineForm } from './PipelineForm';
import { PolicyForm } from './PolicyForm';
import type { SetupWork } from './useSetupWork';

const WHO: Record<string, string> = { you: 'You', cli: 'Run in a terminal', repo: 'In your repo' };

export interface Doing extends SetupWork {
  /** Whether this dashboard may change settings: then checks come with their button. */
  edit: boolean;
  desktop: boolean;
  onSaved: () => Promise<void>;
}

/** One thing that is left: what is missing in a sentence, the button or form that fixes it, and the terminal command as the other way. */
export function CheckFix({ check, doing, main, link }: { check: SetupCheck; doing: Doing; /** Its button is the page's next action. */ main: boolean; /** The step's own link, when that is what fixes this. */ link?: ReactNode }) {
  const action = doing.edit ? setupAction(check) : null;
  const button = action !== null || Boolean(link);
  const { line, command } = checkText(check, { hasButton: button, desktop: doing.desktop });
  const { work, reload, onSaved } = doing;
  const terminal = command && (
    <span className="flex flex-wrap items-center gap-2 text-xs text-dim">
      <span>{button ? 'Or in a terminal' : (WHO[check.fix!.who] ?? 'You')}:</span>
      <CopyCommand command={command} />
    </span>
  );
  return (
    <li className="flex min-w-0 flex-col gap-2 border-line not-first:border-t not-first:pt-3.5">
      <span className={`[overflow-wrap:anywhere] ${check.status === 'fix' ? 'text-ink' : 'text-dim'}`}>{line}</span>
      {action === 'build-image' && <BuildImage work={work} reload={reload} main={main} />}
      {action === 'claude' && <ClaudeSignIn work={work} reload={reload} onSaved={onSaved} main={main} />}
      {action === 'key' && (
        <KeyForm
          name={check.env!}
          onSaved={onSaved}
          hint={
            <>
              It is stored in your Masna folder on this computer and never shown again.{' '}
              <Link href="/settings#credentials" className="underline underline-offset-2 hover:text-ink">
                Where to get it
              </Link>
            </>
          }
        />
      )}
      {action === 'pipeline' && <PipelineForm work={work} reload={reload} onSaved={onSaved} main={main} />}
      {action === 'approver' && <ApproverForm onSaved={onSaved} />}
      {link}
      {action === 'policy' ? <PolicyForm project={check.project} onReady={onSaved} terminal={terminal} /> : terminal}
    </li>
  );
}
