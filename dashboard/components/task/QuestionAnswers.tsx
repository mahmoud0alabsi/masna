'use client';

// The planner's open questions, each with a box for your answer. Sending them asks the planner to
// change its plan; a box left empty keeps what the plan assumes.

import { useState } from 'react';
import { postAction } from '../../lib/api';
import { answersNote } from '../../lib/plan';
import { useSession } from '../LiveProvider';
import { SaveLabel } from '../Saving';
import { Button } from '../ui/button';
import { PlanProse } from './PlanProse';

export function QuestionAnswers({ task, planHash, questions }: { task: number; planHash: string; questions: string[] }) {
  const { session } = useSession();
  const [answers, setAnswers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const note = answersNote(questions, answers);

  const send = async () => {
    if (!note || !session) return;
    setBusy(true);
    setRefused(null);
    const r = await postAction(`/api/tasks/${task}/revise`, { planHash, notes: note }, session.csrf);
    if (!r.ok) {
      setBusy(false);
      setRefused([r.title, r.error].filter(Boolean).join(': ') || 'Masna refused.');
    }
  };

  return (
    <form
      className="mt-2.5 flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      {questions.map((q, i) => (
        <div key={i} className="flex flex-col gap-1.5">
          <PlanProse text={q} />
          <textarea
            aria-label={`Your answer to question ${i + 1}`}
            placeholder="Your answer. Leave empty to keep what the plan does."
            rows={2}
            value={answers[i] ?? ''}
            onChange={(e) => setAnswers((a) => Object.assign([...a], { [i]: e.target.value }))}
            className="rounded-md bg-panel px-2.5 py-2 text-[13px] ring-1 ring-line-2 ring-inset"
          />
        </div>
      ))}
      {refused && (
        <p role="alert" className="text-xs break-words text-bad">
          {refused}
        </p>
      )}
      {note && (
        <Button type="submit" variant="outline" size="sm" disabled={busy} className="self-end">
          <SaveLabel busy={busy} busyText="Sending…" idle="Send answers to the planner" />
        </Button>
      )}
    </form>
  );
}
