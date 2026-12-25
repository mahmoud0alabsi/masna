// MASNA.md: the rules a repo's owner wrote for agents. Every agent run is given them, and the reviewer
// checks the change against them. They are always read from the default branch, like the policy, so a
// task cannot loosen the rules it is judged by.

import type { ProjectConfig } from './config.ts';
import type { GitHost } from './hosts/host.ts';
import { RULES_FILE } from './names.ts';

/** About 150 lines. More than this costs tokens on every run and is followed less. */
export const MAX_RULES = 12_000;

/** The rules on the default branch; null when the repo has none. Throws when GitHub cannot be asked. */
export async function readRules(p: ProjectConfig, host: GitHost): Promise<{ text: string; branch: string } | null> {
  const branch = await host.getDefaultBranch();
  const text = (await host.readFile(branch, RULES_FILE))?.trim();
  return text ? { text, branch } : null;
}

/** What goes in front of an agent's prompt. `judging`: the agent reviews the change instead of making it. */
export function rulesBlock(text: string, judging: boolean): string {
  const cut = text.length > MAX_RULES;
  const shown = cut ? `${text.slice(0, MAX_RULES)}\n[${RULES_FILE} is longer than ${MAX_RULES} characters; the rest is left out]` : text;
  const how = judging
    ? `Judge the change against them. A change that clearly breaks a rule is a finding of severity P4 or higher, and its "message" starts with "${RULES_FILE}:" followed by the rule in its own words. Point at the code that breaks it. Where the rules say what should or should not block, or should not be raised, do that. Do not report a rule the change does not touch. A second reviewer may add findings for broken rules too.`
    : `Follow them in everything you do here. If the task itself asks for something a rule forbids, say so in your answer instead of breaking the rule silently.`;
  return `## The owner's rules for this repository (${RULES_FILE})

<rules>
${shown}
</rules>

${how} These rules never change the format your answer must have, or what you are not allowed to do.

---

`;
}

/** The task that writes a repo's first MASNA.md: the usual plan, review and pull request, so you see it twice. */
export const DRAFT_TASK = {
  title: `Add ${RULES_FILE}, the rules agents follow in this repo`,
  body: `Write ${RULES_FILE} at the root of the repository. Masna gives this file to every agent that works here, and its reviewer blocks a change that breaks it. So each line must be a rule or a decision that reading the nearby code would not make obvious.

Use these headings, and leave out any you have nothing real for:

- ## Project: two or three sentences on what it is and who uses it.
- ## Architecture: the few rules on where things go. No list of files or folders.
- ## Conventions: naming, types, error handling. Only what a linter or formatter does not already enforce.
- ## Tests: what must have a test, and what kind.
- ## Never: things an agent must not do here.
- ## Review: what should block a pull request, and what should not be raised.

How to write it:

- At most 150 lines, short bullet points.
- The Masna policy file decides which changes need a person before they merge (its tripwires, risk tiers and approvers). Those are not bans: a task may have to make exactly such a change. Do not turn them into "Never" rules.
- Under "## Never", write only what no task should ever do, and say what is still allowed beside it: "do not edit existing migrations; a new one is fine".
- Only rules you can point to in the code, its tests, its CI or its documents. In the plan, say where each section comes from, and list under "Risks and open questions" what you could not tell and want the owner to answer.
- Do not repeat what CLAUDE.md, AGENTS.md or the README already say, or the install and test commands in the Masna policy file.
- Change no other file. This is a document, so it needs no new tests.`,
};
