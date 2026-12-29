'use client';

// One of the two files: read it, edit it, save it as a pull request. What is being edited is kept
// in this browser tab, so leaving the page does not lose it.

import { AlertCircle, Check, ExternalLink, Pencil } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { RepoFileCheck, RepoFileId, RepoFileView, RulesView } from '@api/types.ts';
import type { PolicyOp } from '../../../src/setup/policy-form';
import { postAction } from '../../lib/api';
import { changedLines } from '../../lib/rulesPage';
import { useSession } from '../LiveProvider';
import { Markdown } from '../Markdown';
import { Seg } from '../Seg';
import { State } from '../State';
import { Button } from '../ui/button';
import { useApi } from '../useApi';
import { CodeEditor } from './CodeEditor';
import { PolicyForm } from './PolicyForm';
import { CARD, PolicyRead } from './PolicyRead';
import { SaveDialog } from './SaveDialog';

interface Draft {
  text: string;
  /** What the editing started from, and the blob a save replaces. */
  from: string;
  blob: string | null;
}

const MODE_KEY = 'masna.rules.mode';

export function FilePane({ project, file, tabs }: { project: string; file: RepoFileId; tabs: ReactNode }) {
  const { session } = useSession();
  const base = `/api/projects/${encodeURIComponent(project)}`;
  const { data, error, reload } = useApi<RepoFileView>(`${base}/files/${file}`, { project });
  const store = `masna.rules.${project}.${file}`;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [check, setCheck] = useState<RepoFileCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  // Form or File for the policy; Write or Preview for MASNA.md.
  const [mode, setMode] = useState<'form' | 'file'>('form');
  const [preview, setPreview] = useState(false);
  const [raw, setRaw] = useState(false);
  const [saving, setSaving] = useState<{ busy: boolean; error: string | null } | null>(null);
  const [saved, setSaved] = useState<{ pr: number; url: string } | null>(null);
  const asked = useRef(0);

  useEffect(() => {
    try {
      const kept = sessionStorage.getItem(store);
      if (kept) setDraft(JSON.parse(kept) as Draft);
      if (localStorage.getItem(MODE_KEY) === 'file') setMode('file');
    } catch {
      /* storage blocked: nothing is kept */
    }
  }, [store]);
  const keep = useCallback(
    (d: Draft | null) => {
      setDraft(d);
      try {
        if (d && d.text !== d.from) sessionStorage.setItem(store, JSON.stringify(d));
        else sessionStorage.removeItem(store);
      } catch {
        /* storage blocked */
      }
    },
    [store],
  );

  // An editor opened and not typed in follows the file: what shows first may be the last answer.
  useEffect(() => {
    if (!data || !draft || draft.text !== draft.from || draft.blob === data.blob) return;
    const from = data.pending ?? data.text ?? data.starter;
    keep({ text: from, from: data.state === 'missing' && !data.pending ? '' : from, blob: data.blob });
  }, [data, draft, keep]);

  const ask = useCallback(
    async (text: string, op?: PolicyOp): Promise<RepoFileCheck | string> => {
      try {
        const r = await fetch(`${base}/files/check`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': session!.csrf },
          body: JSON.stringify({ file, text, op }),
        });
        const body = (await r.json()) as RepoFileCheck & { error?: string };
        return r.ok ? body : (body.error ?? `Masna answered ${r.status}.`);
      } catch (e) {
        return `Could not reach Masna: ${(e as Error).message}`;
      }
    },
    [base, file, session],
  );

  // The engine reads the text as it is typed: a mistake shows before anything is saved.
  const text = draft?.text;
  useEffect(() => {
    if (text === undefined || !session) return;
    if (check?.text === text) return;
    const mine = ++asked.current;
    const t = setTimeout(async () => {
      const r = await ask(text);
      if (mine !== asked.current) return;
      if (typeof r === 'string') return setFormError(r);
      setFormError(null);
      setCheck(r);
    }, 250);
    return () => clearTimeout(t);
  }, [text, session, ask, check?.text]);

  // Form changes go one at a time: each is made on the result of the last.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef(draft);
  latest.current = draft;
  const change = (op: PolicyOp) => {
    setBusy(true);
    queue.current = queue.current.then(async () => {
      const d = latest.current;
      if (!d) return;
      const r = await ask(d.text, op);
      if (typeof r === 'string') setFormError(r);
      else {
        setFormError(null);
        asked.current++;
        latest.current = { ...d, text: r.text };
        keep(latest.current);
        setCheck(r);
      }
      setBusy(false);
    });
  };

  if (error && !data) return <State kind="error" text={error} />;
  if (!data)
    return (
      <>
        <div className="flex flex-wrap items-center gap-3">{tabs}</div>
        <State kind="loading" text="Reading the file from GitHub…" layout="lines" rows={8} />
      </>
    );

  const canSave = Boolean(session?.can.config);
  const onMain = data.text;
  const start = () => {
    const from = data.pending ?? data.text ?? data.starter;
    setSaved(null);
    setCheck(null);
    setFormError(null);
    setPreview(false);
    // A file that is not there yet is new as a whole.
    keep({ text: from, from: data.state === 'missing' && !data.pending ? '' : from, blob: data.blob });
  };
  const stop = () => {
    keep(null);
    setSaving(null);
  };
  const pickMode = (m: 'form' | 'file') => {
    setMode(m);
    setFormError(null);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      /* this page only */
    }
  };
  const save = async (title: string) => {
    if (!draft) return;
    setSaving({ busy: true, error: null });
    const r = (await postAction(`${base}/files`, { file, text: draft.text, blob: draft.blob, title }, session!.csrf)) as { ok: boolean; error?: string; pr?: number; url?: string };
    if (!r.ok || !r.pr) return setSaving({ busy: false, error: r.error ?? 'Masna could not save it.' });
    await reload();
    stop();
    setSaved({ pr: r.pr, url: r.url! });
  };

  const dirty = Boolean(draft && draft.text !== draft.from);
  const current = check && check.text === draft?.text ? check : null;
  const changed = draft && dirty ? changedLines(draft.from, draft.text) : new Set<number>();
  const problem = current?.error ?? null;
  const tooLong = data.maxLength !== null && (draft?.text.length ?? onMain?.length ?? 0) > data.maxLength;
  const lines = !dirty ? 'nothing changed yet' : changed.size ? `${changed.size} ${changed.size === 1 ? 'line' : 'lines'} changed` : 'lines removed';

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {tabs}
        <div className="flex flex-wrap items-center gap-2">
          {!draft && data.url && (
            <Button asChild variant="ghost" size="sm">
              <a href={data.url} target="_blank" rel="noreferrer">
                <ExternalLink aria-hidden />
                GitHub
              </a>
            </Button>
          )}
          {!draft && file === 'policy' && onMain !== null && (
            <Button variant="outline" size="sm" aria-pressed={raw} onClick={() => setRaw(!raw)}>
              {raw ? 'View summary' : 'View file'}
            </Button>
          )}
          {!draft && data.state !== 'blocked' && canSave && (
            <Button size="sm" onClick={start}>
              <Pencil aria-hidden />
              {data.state === 'missing' && !data.pending ? 'Write it' : 'Edit'}
            </Button>
          )}
          {draft && file === 'policy' && (
            <Seg
              role="radiogroup"
              label="How to edit"
              value={mode}
              options={[
                { value: 'form', label: 'Form' },
                { value: 'file', label: 'File' },
              ]}
              onChange={pickMode}
            />
          )}
          {draft && file === 'rules' && (
            <span className="xl:hidden">
              <Seg
                role="radiogroup"
                label="Write or preview"
                value={preview ? 'preview' : 'write'}
                options={[
                  { value: 'write', label: 'Write' },
                  { value: 'preview', label: 'Preview' },
                ]}
                onChange={(v) => setPreview(v === 'preview')}
              />
            </span>
          )}
          {draft && !dirty && (
            <Button variant="ghost" size="sm" onClick={stop}>
              Close
            </Button>
          )}
        </div>
      </div>

      {data.error && <p className={CARD}>{data.error}</p>}
      {saved && (
        <p role="status" className={CARD}>
          Saved in{' '}
          <a href={saved.url} target="_blank" rel="noreferrer" className="text-masna underline underline-offset-2">
            pull request #{saved.pr}
          </a>
          . Merge it on GitHub to put it in force.
        </p>
      )}
      {!draft && data.pr && !saved && (
        <p className={`${CARD} text-you`}>
          A change is waiting in{' '}
          <a href={data.pr.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
            pull request #{data.pr.number}
          </a>
          . <span className="text-dim">Below is what is in force on {data.branch}. Edit continues from the waiting version.</span>
        </p>
      )}
      {!draft && data.problem && (
        <p role="alert" className={`${CARD} text-bad`}>
          The file on {data.branch} cannot be read: {data.problem}
        </p>
      )}

      {!draft && data.state === 'missing' && (
        <div className={CARD}>
          <p>
            <span className="code text-xs">{data.path}</span> is not on {data.branch} yet.
          </p>
          {file === 'rules' ? <DraftIt project={project} /> : <p className="text-dim">Write it here, or let Get started add it with your install and test commands.</p>}
        </div>
      )}
      {!draft && onMain !== null && file === 'policy' && (raw || !data.policy ? <CodeEditor yaml label={data.path} value={onMain} /> : <PolicyRead policy={data.policy} builtin={data.builtin} />)}
      {!draft && onMain !== null && file === 'rules' && (
        <div className={`${CARD} max-w-[760px]`}>
          {tooLong && <p className="mb-2 text-you">It is longer than {data.maxLength!.toLocaleString('en')} characters: agents only get the first part.</p>}
          <Markdown text={onMain} />
        </div>
      )}

      {draft && file === 'policy' && mode === 'file' && <CodeEditor yaml label={data.path} value={draft.text} onChange={(v) => keep({ ...draft, text: v })} changed={changed} bad={current?.line} />}
      {draft && file === 'policy' && mode === 'form' &&
        (current?.policy ? (
          <PolicyForm policy={current.policy} builtin={data.builtin} change={change} />
        ) : check?.policy && !current ? (
          <PolicyForm policy={check.policy} builtin={data.builtin} change={change} />
        ) : problem || formError ? (
          <p className={CARD}>{formError ?? 'The file has a mistake, so the form cannot show it. Fix it under File.'}</p>
        ) : (
          <State kind="loading" text="Reading the file…" layout="settings" />
        ))}
      {draft && file === 'rules' && (
        <div className="grid items-start gap-4 xl:grid-cols-2">
          <div className={preview ? 'hidden xl:block' : ''}>
            <textarea
              aria-label={data.path}
              value={draft.text}
              onChange={(e) => keep({ ...draft, text: e.target.value })}
              className="code field-sizing-content min-h-80 w-full resize-y rounded-xl bg-sunk px-4 py-3 text-[12.5px] leading-[20px] shadow-[inset_0_0_0_1px_var(--line)]"
            />
          </div>
          <div className={`${CARD} ${preview ? '' : 'hidden xl:block'}`}>
            <Markdown text={draft.text} />
          </div>
        </div>
      )}

      {draft && (
        <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-panel px-4 py-3 text-[13px] shadow-pop ring-1 ring-line-2">
          <div role="status" className="flex min-w-0 flex-wrap items-center gap-x-2">
            {problem || formError ? (
              <>
                <AlertCircle aria-hidden className="size-4 shrink-0 text-bad" />
                <span className="break-words text-bad">
                  {formError ?? `${current?.line ? `Line ${current.line}: ` : ''}${problem}`}
                </span>
              </>
            ) : file === 'rules' ? (
              <>
                {tooLong ? <AlertCircle aria-hidden className="size-4 text-you" /> : <Check aria-hidden className="size-4 text-ok" />}
                <span>
                  {draft.text.length.toLocaleString('en')} of {data.maxLength!.toLocaleString('en')} characters
                </span>
                <span className="text-dim">
                  · {tooLong ? 'agents only get the first part' : 'agents read all of it'} · {lines}
                </span>
              </>
            ) : (
              <>
                <Check aria-hidden className="size-4 text-ok" />
                <span>{current ? 'Policy is valid' : 'Checking…'}</span>
                <span className="text-dim">· {lines}</span>
              </>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={stop}>
              Discard
            </Button>
            <Button size="sm" onClick={() => setSaving({ busy: false, error: null })} disabled={!dirty || busy || Boolean(problem) || (file === 'policy' && !current)}>
              Review changes
            </Button>
          </div>
        </div>
      )}

      {draft && saving && (
        <SaveDialog
          before={draft.from}
          after={draft.text}
          pr={data.pr?.number ?? null}
          what={file === 'policy' ? 'Change what Masna needs you to review' : 'Change the rules agents follow (MASNA.md)'}
          busy={saving.busy || busy}
          error={saving.error}
          onSave={save}
          onClose={() => setSaving(null)}
        />
      )}
    </>
  );
}

/** Has Masna write the first MASNA.md as a task, as the Workflow page does. */
function DraftIt({ project }: { project: string }) {
  const router = useRouter();
  const { session } = useSession();
  const { data } = useApi<RulesView>(`/api/projects/${encodeURIComponent(project)}/rules`, { project });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!data) return null;
  if (data.task)
    return (
      <Link href={`/p/${encodeURIComponent(project)}/tasks/${data.task.num}`} className="text-masna underline underline-offset-2">
        Task #{data.task.num} is writing it
      </Link>
    );
  if (data.cannotDraft || !session?.can.tasks) return <p className="text-dim">{data.cannotDraft}</p>;
  const draft = async () => {
    setBusy(true);
    const r = await postAction('/api/tasks', { project, ...data.draft }, session.csrf);
    setBusy(false);
    if (r.ok && r.id) router.push(`/p/${encodeURIComponent(project)}/tasks/${r.num ?? r.id}`);
    else setErr(r.error ?? 'Masna could not create the task.');
  };
  return (
    <div className="mt-2 flex flex-col items-start gap-1.5">
      <p className="text-dim">Write it yourself, or have Masna draft it: you approve the plan, then review the pull request.</p>
      <Button variant="outline" size="sm" onClick={draft} disabled={busy}>
        {busy ? 'Creating…' : 'Draft it'}
      </Button>
      {err && (
        <p role="alert" className="text-bad">
          {err}
        </p>
      )}
    </div>
  );
}
