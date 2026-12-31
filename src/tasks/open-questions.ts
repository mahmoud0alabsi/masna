// Whether a plan still asks the person something. A plan that does is not started without them.

/** A line that says there is nothing to ask: "None.", "N/A", "None, all clear". "None of the …?" is a question. */
const NOTHING = /^[\s*+-]*(none|n\/a|no open questions)(\s*$|\s*[.,;:(–—-][^?]*$)/i;

/** True when the plan has an "Open questions" part that lists something. */
export function hasOpenQuestions(plan: string): boolean {
  let fence = false;
  let inside = false;
  for (const line of plan.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const head = !fence && /^#{1,4}\s+(.+?)\s*#*$/.exec(line);
    // A "Risks and open questions" part does not say which line is which, and is read as risks.
    if (head) inside = /open questions?|^questions\b/i.test(head[1]) && !/\brisks?\b/i.test(head[1]);
    else if (inside && line.trim() && !NOTHING.test(line)) return true;
  }
  return false;
}
