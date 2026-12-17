'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import type { OrchestrationView, Task } from '@api/types.ts';
import { postAction } from '../lib/api';
import { buildCommands, type Command } from '../lib/commands';
import { useProjects, useSession } from './LiveProvider';
import { PALETTE_EVENT, setTheme } from './shellEvents';
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from './ui/command';
import { useApi } from './useApi';
import { useRoute } from './useRoute';

/** cmdk handles Enter at its root; a focused button in the confirm step must act on it itself. */
const onEnter = (f: () => void) => (e: React.KeyboardEvent) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  e.stopPropagation();
  f();
};

const ITEM = 'flex cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2 text-sm data-[selected=true]:bg-raise data-[disabled=true]:opacity-50';

/** ⌘K: jump anywhere, or act, within what this session may do. */
export function Palette() {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<Command | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const route = useRoute();
  const projects = useProjects();
  const { session } = useSession();
  const project = route && 'project' in route && route.project ? route.project : null;
  const enc = project ? encodeURIComponent(project) : '';
  const current = useApi<OrchestrationView>(open && project ? `/api/projects/${enc}/orchestration` : null, { project: project ?? undefined, runs: true });
  const tasks = useApi<Task[]>(open && project ? `/api/projects/${enc}/tasks` : null, { project: project ?? undefined });

  useEffect(() => {
    const show = () => setOpen(true);
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener(PALETTE_EVENT, show);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener(PALETTE_EVENT, show);
      window.removeEventListener('keydown', key);
    };
  }, []);
  useEffect(() => {
    if (!open) {
      setConfirm(null);
      setResult(null);
    }
  }, [open]);

  const commands = useMemo(
    () => (session && projects ? buildCommands({ projects, session, current: current.data ?? undefined, tasks: tasks.data ?? undefined }) : []),
    [session, projects, current.data, tasks.data],
  );

  const run = async (c: Command) => {
    if (c.confirm && confirm?.id !== c.id) {
      setConfirm(c);
      return;
    }
    setConfirm(null);
    if (c.href) {
      setOpen(false);
      router.push(c.href);
      return;
    }
    if (c.theme) {
      setTheme(c.theme);
      setResult({ ok: true, text: `Theme set to ${c.theme}.` });
      return;
    }
    if (c.post && session) {
      setBusy(true);
      const r = await postAction(c.post.path, c.post.body, session.csrf);
      setBusy(false);
      setResult({ ok: r.ok, text: r.ok ? `Done: ${c.label}.` : `${c.label}: ${r.error ?? 'the factory refused.'}` });
    }
  };

  const groups: Command['group'][] = ['Jump', 'Act'];
  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title="Jump or act"
      description="Jump to a page, a PR or a task, or act within what you may do."
      showCloseButton={false}
      className="top-[12vh] translate-y-0 border-line bg-panel text-ink sm:max-w-[640px]"
    >
      {confirm ? (
        <div className="flex flex-col gap-3 p-4">
          <p className="text-sm font-semibold">{confirm.label}</p>
          <p className="text-sm text-dim">{confirm.confirm}</p>
          <div className="flex gap-2">
            <button type="button" autoFocus onClick={() => run(confirm)} onKeyDown={onEnter(() => run(confirm))} className="rounded-md border border-st-stuck px-3 py-1.5 text-sm text-st-stuck hover:bg-st-stuck/10">
              {confirm.label}
            </button>
            <button type="button" onClick={() => setConfirm(null)} onKeyDown={onEnter(() => setConfirm(null))} className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-raise">
              Back
            </button>
          </div>
        </div>
      ) : (
        <>
          <CommandInput placeholder="Jump to a page, a PR or a task, or act…"/>
          <CommandList className="max-h-[50vh] p-1">
            <CommandEmpty className="py-6 text-center text-sm text-dim">Nothing matches.</CommandEmpty>
            {groups.map((g) => (
              <CommandGroup key={g} heading={g} className="[&_[cmdk-group-heading]]:mono [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wide">
                {commands
                  .filter((c) => c.group === g)
                  .map((c) => (
                    <CommandItem key={c.id} value={c.id} keywords={[c.label, ...(c.keywords ?? [])]} disabled={busy} onSelect={() => run(c)} className={ITEM}>
                      <span>{c.label}</span>
                      {c.confirm && <span className="text-xs text-dim">asks first</span>}
                    </CommandItem>
                  ))}
              </CommandGroup>
            ))}
          </CommandList>
        </>
      )}
      <div role="status" className={`border-t border-line px-4 py-2 text-xs ${result ? (result.ok ? 'text-dim' : 'text-st-stuck') : 'text-dim'}`}>
        {busy ? 'Working…' : (result?.text ?? '↑↓ to move · Enter to run · Esc to close')}
      </div>
    </CommandDialog>
  );
}
