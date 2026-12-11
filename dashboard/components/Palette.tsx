'use client';

import { Command as Cmdk } from 'cmdk';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import type { OrchestrationView, Task } from '@api/types.ts';
import { postAction } from '../lib/api';
import { buildCommands, type Command } from '../lib/commands';
import { useProjects, useSession } from './LiveProvider';
import { PALETTE_EVENT, setTheme } from './Shell';
import { useApi } from './useApi';
import { useRoute } from './useRoute';

/** cmdk handles Enter at its root; a focused button in the confirm step must act on it itself. */
const onEnter = (f: () => void) => (e: React.KeyboardEvent) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  e.stopPropagation();
  f();
};

const ITEM = 'flex cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2 text-sm aria-selected:bg-raise data-[disabled=true]:opacity-50';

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
    <Cmdk.Dialog
      open={open}
      onOpenChange={setOpen}
      label="Jump or act"
      overlayClassName="fixed inset-0 z-40 bg-black/40"
      contentClassName="fixed left-1/2 top-[12vh] z-50 w-[min(640px,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-xl border border-line bg-panel text-ink shadow-2xl"
    >
      {confirm ? (
        <div className="flex flex-col gap-3 p-4">
          <p className="text-sm font-semibold">{confirm.label}</p>
          <p className="text-sm text-dim">{confirm.confirm}</p>
          <div className="flex gap-2">
            <button type="button" autoFocus onClick={() => run(confirm)} onKeyDown={onEnter(() => run(confirm))} className="rounded-md border border-coral px-3 py-1.5 text-sm text-coral hover:bg-coral/10">
              {confirm.label}
            </button>
            <button type="button" onClick={() => setConfirm(null)} onKeyDown={onEnter(() => setConfirm(null))} className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-raise">
              Back
            </button>
          </div>
        </div>
      ) : (
        <>
          <Cmdk.Input placeholder="Jump to a page, a PR or a task, or act…" className="w-full border-b border-line bg-transparent px-4 py-3 text-sm outline-none placeholder:text-dim" />
          <Cmdk.List className="max-h-[50vh] overflow-y-auto p-2">
            <Cmdk.Empty className="px-3 py-6 text-center text-sm text-dim">Nothing matches.</Cmdk.Empty>
            {groups.map((g) => (
              <Cmdk.Group key={g} heading={g} className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-dim">
                {commands
                  .filter((c) => c.group === g)
                  .map((c) => (
                    <Cmdk.Item key={c.id} value={c.id} keywords={[c.label, ...(c.keywords ?? [])]} disabled={busy} onSelect={() => run(c)} className={ITEM}>
                      <span>{c.label}</span>
                      {c.confirm && <span className="text-xs text-dim">asks first</span>}
                    </Cmdk.Item>
                  ))}
              </Cmdk.Group>
            ))}
          </Cmdk.List>
        </>
      )}
      <div role="status" className={`border-t border-line px-4 py-2 text-xs ${result ? (result.ok ? 'text-dim' : 'text-coral') : 'text-dim'}`}>
        {busy ? 'Working…' : (result?.text ?? '↑↓ to move · Enter to run · Esc to close')}
      </div>
    </Cmdk.Dialog>
  );
}
