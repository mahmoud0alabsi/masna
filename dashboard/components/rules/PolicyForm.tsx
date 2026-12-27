'use client';

// The policy as a form. Every control sends one change to the engine, which rewrites that value in
// the file's text and leaves the rest, so the form and the file are always the same thing.

import { Lock, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { Policy, Tripwire } from '../../../src/policy';
import type { PolicyOp } from '../../../src/setup/policy-form';
import { riskChip } from '../../lib/chip';
import { tierPaths, TIERS } from '../../lib/rulesPage';
import { Chip } from '../Chip';
import { Seg } from '../Seg';
import { Button } from '../ui/button';
import { BuiltIn, CARD, CARD_H, PATH_CHIP, TIER_NAME } from './PolicyRead';

const INPUT = 'h-[30px] min-w-0 rounded-md bg-panel px-2.5 text-[13px] ring-1 ring-line-2 ring-inset disabled:opacity-60';
const ADD = 'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs text-dim ring-1 ring-line-2 ring-inset hover:text-ink';

/** A value typed in place: sent when you leave the field or press Enter, put back by Escape. */
function Field({ value, onCommit, label, className = '', number }: { value: string; onCommit: (v: string) => void; label: string; className?: string; number?: boolean }) {
  const [typed, setTyped] = useState(value);
  useEffect(() => setTyped(value), [value]);
  const commit = () => {
    if (typed !== value) onCommit(typed);
  };
  return (
    <input
      aria-label={label}
      value={typed}
      inputMode={number ? 'numeric' : undefined}
      onChange={(e) => setTyped(number ? e.target.value.replace(/\D/g, '') : e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setTyped(value);
      }}
      className={`${INPUT} ${className}`}
    />
  );
}

function AddPath({ onAdd, to }: { onAdd: (path: string) => void; to: string }) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState('');
  const done = () => {
    if (path.trim()) onAdd(path.trim());
    setPath('');
    setOpen(false);
  };
  return open ? (
    <input
      autoFocus
      aria-label={`New path for ${to}`}
      placeholder="src/auth/**"
      value={path}
      onChange={(e) => setPath(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => {
        if (e.key === 'Enter') done();
        if (e.key === 'Escape') {
          setPath('');
          setOpen(false);
        }
      }}
      className={`${INPUT} code h-6 w-48 text-xs`}
    />
  ) : (
    <button type="button" onClick={() => setOpen(true)} className={ADD}>
      <Plus aria-hidden className="size-3" />
      Add path
    </button>
  );
}

const Editable = ({ path, onRemove }: { path: string; onRemove: () => void }) => (
  <span className={`${PATH_CHIP} pr-1`}>
    {path}
    <button type="button" onClick={onRemove} aria-label={`Remove ${path}`} className="sf-tap rounded-sm text-dim hover:text-bad">
      <X aria-hidden className="size-3" />
    </button>
  </span>
);

function NewGroup({ onAdd }: { onAdd: (name: string, path: string) => void }) {
  const [name, setName] = useState('');
  const [path, setPath] = useState('');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim() || !path.trim()) return;
        onAdd(name.trim(), path.trim());
        setName('');
        setPath('');
      }}
      className="flex flex-wrap items-center gap-2 border-t border-line py-2.5"
    >
      <input aria-label="New group name" placeholder="New group, such as emails" value={name} onChange={(e) => setName(e.target.value)} className={`${INPUT} w-[180px]`} />
      <input aria-label="First path of the new group" placeholder="src/mail/**" value={path} onChange={(e) => setPath(e.target.value)} className={`${INPUT} code w-48 text-xs`} />
      <Button type="submit" variant="outline" size="sm" disabled={!name.trim() || !path.trim()}>
        <Plus aria-hidden />
        Add group
      </Button>
    </form>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-1.5">
    <span>{label}</span>
    {children}
  </label>
);

export function PolicyForm({ policy, builtin, change }: { policy: Policy; builtin: Tripwire[]; change: (op: PolicyOp) => void }) {
  return (
    <>
      <section className={CARD}>
        <h2 className={`${CARD_H} mb-1`}>Risk levels</h2>
        {tierPaths(policy).map((t, i) => (
          <div key={t.tier} className={`grid grid-cols-[72px_minmax(0,1fr)] gap-3 py-3 ${i ? 'border-t border-line' : ''}`}>
            <Chip tone={riskChip(t.tier)} className="justify-self-start">
              {TIER_NAME[t.tier]}
            </Chip>
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-dim">Files matching</span>
                {t.tier === 'high' ? (
                  <span className="flex items-center gap-1.5 text-dim">
                    <Lock aria-hidden className="size-3.5" />
                    Always waits for you
                  </span>
                ) : (
                  <Seg
                    role="radiogroup"
                    label={`What happens to a ${t.tier} change`}
                    value={policy.autoMerge[t.tier]}
                    options={[
                      { value: 'auto', label: 'Merge on its own' },
                      { value: 'human', label: 'Wait for me' },
                    ]}
                    onChange={(action) => change({ op: 'auto-merge', tier: t.tier as 'low' | 'medium', action })}
                  />
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {t.paths.map((p) => (
                  <Editable key={`${p.rule}:${p.path}`} path={p.path} onRemove={() => change({ op: 'remove-path', list: 'rules', index: p.rule, path: p.path })} />
                ))}
                <AddPath to={`${t.tier} risk`} onAdd={(path) => change(t.first === null ? { op: 'add-rule', tier: t.tier, path } : { op: 'add-path', list: 'rules', index: t.first, path })} />
              </div>
              {t.except.length > 0 && <p className="text-xs break-words text-dim">Except {t.except.join(', ')}</p>}
            </div>
          </div>
        ))}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
          <span>A file no rule covers is</span>
          <Seg role="radiogroup" label="The risk of a file no rule covers" value={policy.defaultTier} options={TIERS.map((v) => ({ value: v, label: TIER_NAME[v] }))} onChange={(tier) => change({ op: 'default-tier', tier })} />
        </div>
      </section>

      <section className={CARD}>
        <h2 className={`${CARD_H} mb-1`}>Always needs you, whatever the risk</h2>
        {policy.tripwires.map((t, index) => (
          <div key={index} className={`grid items-start gap-x-3 gap-y-1.5 py-2.5 sm:grid-cols-[180px_minmax(0,1fr)] ${index ? 'border-t border-line' : ''}`}>
            <div className="flex items-center gap-1">
              <Field label="Group name" value={t.name} onCommit={(name) => change({ op: 'rename-tripwire', index, name })} className="flex-1" />
              <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove the group ${t.name}`} title="Remove this group" onClick={() => change({ op: 'remove-item', list: 'tripwires', index })}>
                <Trash2 aria-hidden />
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {t.paths.map((p) => (
                <Editable key={p} path={p} onRemove={() => change({ op: 'remove-path', list: 'tripwires', index, path: p })} />
              ))}
              <AddPath to={t.name} onAdd={(path) => change({ op: 'add-path', list: 'tripwires', index, path })} />
            </div>
          </div>
        ))}
        <NewGroup onAdd={(name, path) => change({ op: 'add-tripwire', name, path })} />
        <BuiltIn builtin={builtin} />
      </section>

      <section className={CARD}>
        <h2 className={`${CARD_H} mb-1`}>Size limits</h2>
        {(['low', 'medium'] as const).map((tier) => (
          <div key={tier} className="flex flex-wrap items-center gap-x-1.5 gap-y-1 py-1">
            <span>A {tier} change over</span>
            {(['max_lines', 'max_files'] as const).map((key, i) => {
              const now = policy.sizeLimits[tier]?.[key === 'max_lines' ? 'maxLines' : 'maxFiles'];
              const unit = key === 'max_lines' ? 'lines' : 'files';
              return (
                <span key={key} className="contents">
                  {i > 0 && <span>or</span>}
                  <Field number label={`Most ${unit} of a ${tier} change`} value={now === undefined ? '' : String(now)} onCommit={(v) => change({ op: 'limit', tier, key, value: v ? Number(v) : null })} className="code w-20 text-right" />
                  <span>{unit}</span>
                </span>
              );
            })}
            <span>counts as {tier === 'low' ? 'medium' : 'high'}.</span>
          </div>
        ))}
        <p className="text-xs text-dim">Leave a box empty for no limit.</p>
      </section>

      <section className={CARD}>
        <h2 className={`${CARD_H} mb-1`}>Testing</h2>
        <Row label="Install command">
          <Field label="Install command" value={policy.pipeline.installCommand ?? ''} onCommit={(value) => change({ op: 'command', key: 'install_command', value })} className="code w-full max-w-80 text-xs" />
        </Row>
        <Row label="Test command">
          <Field label="Test command" value={policy.pipeline.testCommand ?? ''} onCommit={(value) => change({ op: 'command', key: 'test_command', value })} className="code w-full max-w-80 text-xs" />
        </Row>
        <p className="mt-2 border-t border-line pt-2.5 text-dim">Reviewers, screenshots, approvers and checks on added lines are edited under File.</p>
      </section>
    </>
  );
}
