// Fills a fresh Masna home with one example project, "budget-app". Everything in it is made up.
// Run by record.ts, once for every state a visitor can bring the example to:
//   node seed.ts <home folder> <GitHub address> <task 5> <task 6> <task 7>
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { openDb } from "../../src/db.ts";
import { Ledger } from "../../src/ledger.ts";

const [home, github, ...choices] = process.argv.slice(2);
/** What the visitor did with the three tasks that wait for them. */
const did: Record<number, string> = { 5: choices[0], 6: choices[1], 7: choices[2] };

rmSync(home, { recursive: true, force: true });
mkdirSync(home, { recursive: true });
writeFileSync(
  `${home}/masna.yml`,
  `deployment: individual
github_login: sam
projects:
  - id: budget-app
    host: github
    repo: you/budget-app
    api_url: ${github}
    token_env: DEMO_TOKEN
    write_token_env: DEMO_TOKEN
    push_token_env: DEMO_TOKEN
    advisory_channel: comment
    policy_path: .masna/policy.yml
    mode: enforce
    pipeline: on
    agent: { runner: claude-code, reviewer: claude-code }
    enforce: { style: gate, identity: token, token_env: DEMO_TOKEN, ci_checks: [check] }
    workflow: { preset: careful }
workers: { jobs: 4, agents: 5 }
`,
);
const db = await openDb(home);
const L = await Ledger.open(db);
const P = "budget-app",
  me = "sam@example.com",
  H = (s: string, n = 40) => createHash("sha1").update(s).digest("hex").slice(0, n);
const now = Date.now(),
  ago = (m: number) => new Date(now - m * 60e3).toISOString();
const run = (sql: string, a: any[]) =>
  db.query(
    sql.replace(
      /\?/g,
      (() => {
        let i = 0;
        return () => `$${++i}`;
      })(),
    ),
    a,
  );
const ins = (t: string, o: Record<string, any>) =>
  run(
    `INSERT INTO ${t} (${Object.keys(o).join(",")}) VALUES (${Object.keys(o)
      .map(() => "?")
      .join(",")})`,
    Object.values(o).map((v) => (v && typeof v === "object" ? JSON.stringify(v) : v)),
  );
const settings = {
  buildTasks: true,
  planApproval: "always",
  review: "debate",
  challenger: null,
  testFirst: "separate",
  testApproval: false,
  guardTests: true,
  fixRounds: 3,
  blockAt: 4,
  screenshots: true,
  localCi: true,
  fixPrComments: true,
  ciFixRounds: 3,
  fixOwnPrCi: true,
  reviewOwnPrs: false,
  maxReviewLines: null,
};
const evs: [string, string, any][] = [];
const ev = (m: number, t: string, p: any) => evs.push([ago(m), t, p]);
/** Run ids start at a hundred for each task, so one task's runs keep their ids whatever the others do. */
const runs: Record<number, number> = {};
const agent = async (
  task: number,
  role: string,
  start: number,
  mins: number | null,
  summary: string,
  usage: any = { costUsd: 0.1, inputTokens: 9000, outputTokens: 3000, model: "claude-opus-5-6" },
) => {
  const runId = task * 100 + (runs[task] = (runs[task] ?? 0) + 1);
  const tool = ["test", "install"].includes(role) ? "docker" : role === "ci" ? "act" : "claude-code";
  await ins("agent_runs", {
    id: runId,
    task_id: task,
    role,
    runner: tool,
    started_at: ago(start),
    ended_at: mins === null ? null : ago(start - mins),
    exit_code: mins === null ? null : 0,
    ok: mins === null ? 0 : 1,
    summary,
    usage: tool === "claude-code" && mins !== null ? usage : null,
    transcript_path: null,
  });
  if (tool === "claude-code" && mins !== null)
    await ins("spend", {
      project: P,
      task_id: task,
      pr_number: null,
      source: role,
      runner: tool,
      model: usage.model,
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      usd: usage.costUsd,
      priced: "reported",
      run_id: runId,
      at: ago(start - mins),
    });
};

interface T {
  id: number;
  title: string;
  body: string;
  state: string;
  pr?: number;
  files: [string, number, number, string?][];
  age: number;
  plan: string;
  steps: string[];
  findings?: any[];
  tier?: string;
  reasons?: string[];
  trip?: any[];
  merged?: "auto" | "you";
  mergedAt?: number;
  passed?: number;
  tests?: string[];
}
const tasks: T[] = [
  {
    id: 1,
    title: "Fix typos in the setup guide",
    body: "A few typos in docs/setup.md. Fix them, change nothing else.",
    state: "done",
    pr: 41,
    files: [["docs/setup.md", 6, 6]],
    age: 1500,
    merged: "auto",
    plan: "### What will change and why\n- Correct the spelling mistakes in `docs/setup.md`. No meaning changes.",
    steps: ["Correct the typos in `docs/setup.md`."],
    tier: "low",
    reasons: ["tier low from docs/setup.md (rule docs)", "low tier may merge automatically"],
    passed: 58,
  },
  {
    id: 2,
    title: "Add tests for date parsing",
    body: "Date parsing has no tests for leap years and time zones.",
    state: "done",
    pr: 43,
    files: [["src/dates.test.ts", 86, 0, "added"]],
    age: 1180,
    merged: "auto",
    plan: "### What will change and why\n- Add tests for leap years, month ends and time zones. The code itself doesn't change.",
    steps: ["Add the tests in `src/dates.test.ts`."],
    tier: "low",
    reasons: ["tier low from src/dates.test.ts (rule tests)", "low tier may merge automatically"],
    passed: 66,
  },
  {
    id: 3,
    title: "Rewrite the getting started guide",
    body: "The guide still describes the old setup. Rewrite it for new users.",
    state: "done",
    pr: 45,
    files: [["docs/getting-started.md", 262, 158]],
    age: 900,
    merged: "you",
    plan: "### What will change and why\n- Rewrite the guide around the first ten minutes: install, add a budget, add a transaction.",
    steps: ["Rewrite `docs/getting-started.md`."],
    tier: "medium",
    reasons: [
      "tier low from docs/getting-started.md (rule docs)",
      "size escalation low→medium: 420 lines / 1 files exceeds low limit",
      "medium tier needs a human",
    ],
    passed: 66,
  },
  {
    id: 4,
    title: "Update the FAQ",
    body: "Answer the three questions people keep asking.",
    state: "done",
    pr: 46,
    files: [["docs/faq.md", 28, 2]],
    age: 420,
    merged: "auto",
    plan: "### What will change and why\n- Add answers about exports, currencies and backups.",
    steps: ["Add the answers to `docs/faq.md`."],
    tier: "low",
    reasons: ["tier low from docs/faq.md (rule docs)", "low tier may merge automatically"],
    passed: 66,
  },
  {
    id: 5,
    title: "Refresh the session token",
    body: "People are signed out after an hour. Refresh the session token while they are active.",
    state: "pr_open",
    pr: 42,
    files: [["src/auth/session.ts", 7, 2]],
    age: 160,
    plan: "### What will change and why\n- Refresh the token when it has less than ten minutes left, so an active person stays signed in.\n\n### Risks\n- A stolen token could be refreshed too. The refresh keeps the original 30-day limit.",
    steps: ["Refresh the token in `src/auth/session.ts`."],
    tier: "high",
    trip: ["auth-and-payments: src/auth/session.ts (security and money paths)"],
    reasons: [
      "tier medium from src/auth/session.ts (rule app-code)",
      "tripwire auth-and-payments: src/auth/session.ts (security and money paths)",
      "high tier always needs a human",
    ],
    passed: 71,
    tests: ["refreshes a token close to its end", "keeps the 30-day limit"],
  },
  {
    id: 6,
    title: "Let people edit budget limits",
    body: "Limits are fixed today. Let people change the limit of each budget.\n\n* Add an Edit button to each budget.\n* Check the new limit before it is saved.\n* Cancel keeps the old limit.",
    state: "pr_open",
    pr: 44,
    files: [
      ["src/budgets/form.tsx", 0, 0],
      ["src/budgets/form.test.tsx", 0, 0, "added"],
    ],
    age: 95,
    plan: '### What will change and why\nAdd an Edit button to each budget. The new limit is checked before it is saved, and Cancel keeps the old one.\n\n### Approach\n- **Form:** `BudgetRow` in `src/budgets/form.tsx` gets an edit mode with one field, Save and Cancel.\n- **Check:** use `parseLimit` and `setLimit` from `src/budgets/limits.ts`. A limit below zero is refused with a clear message.\n- How budgets are stored does not change.\n\n### Files\n- `src/budgets/form.tsx`\n- `src/budgets/form.test.tsx`\n\n### Tests\n- Saves a new limit for a budget\n- Refuses a limit below zero\n- Keeps the old limit when you cancel\n\n### Risks\n- A limit of 0 is allowed and means "spend nothing here".',
    steps: [
      "Add an edit mode with Save and Cancel to `BudgetRow` in `src/budgets/form.tsx`.",
      "Refuse a limit that is not a number or is below zero.",
      "Cover saving, refusing and cancelling in `src/budgets/form.test.tsx`.",
    ],
    tier: "medium",
    reasons: ["tier medium from src/budgets/form.tsx (rule app-code)", "medium tier needs a human"],
    passed: 74,
    tests: ["saves a new limit for a budget", "refuses a limit below zero", "keeps the old limit when you cancel"],
    findings: [
      {
        severity: "minor",
        priority: 3,
        file: "src/budgets/form.tsx",
        lines: [17, 17],
        evidence: "setDraft(String(budget.limit));",
        confidence: "high",
        message: 'A limit of 1234.5 opens as "1234.5", not "1,234.50" like the rest of the page.',
        foundBy: "General",
        debate: "agreed",
      },
      {
        severity: "minor",
        priority: 2,
        file: "src/budgets/form.tsx",
        lines: [36, 46],
        evidence: "if (draft === null) {",
        confidence: "medium",
        message: "After Save the focus is lost. Move it back to the Edit button.",
        foundBy: "General",
        debate: "downgraded",
        challenge: "Worth doing, but the page still works with a keyboard.",
      },
    ],
  },
  {
    id: 7,
    title: "Remind me before a bill is due",
    body: "Show a reminder three days before a bill is due.",
    state: "plan_review",
    files: [],
    age: 24,
    plan: "### What will change and why\nShow a reminder at the top of the page three days before a bill is due.\n\n### Approach\n- **Reminders:** a new `dueSoon` in `src/bills/reminders.ts` picks the bills due in the next three days.\n- **Page:** a short list above the budgets, with a button to hide each one until tomorrow.\n\n### Open questions\n- Should a bill that is already late stay in the list? I'd keep it until it is paid.\n\n### Risks\n- Hiding a reminder is stored in the browser, so it shows again on another device.\n- A bill due in another time zone could appear a day early.",
    steps: ["Add `dueSoon` in `src/bills/reminders.ts`.", "Show the reminders above the budgets."],
  },
  {
    id: 8,
    title: "Export a month as CSV",
    body: "Add a button that downloads the month's transactions as a CSV file.",
    state: "building",
    files: [],
    age: 31,
    plan: "### What will change and why\nAdd an Export button that downloads the month's transactions as a CSV file.",
    steps: ["Write `toCsv` in `src/export/csv.ts`.", "Add the Export button."],
  },
  {
    id: 9,
    title: "Show spending by category",
    body: "A small chart of this month's spending by category.",
    state: "reviewing",
    files: [["src/spending/chart.tsx", 92, 0, "added"]],
    age: 48,
    plan: "### What will change and why\nShow this month's spending by category as a small bar chart.",
    steps: ["Add the chart in `src/spending/chart.tsx`."],
  },
];
// The counts come from the example diffs, so the lists and the diffs agree.
for (const t of tasks)
  for (const f of t.files) {
    let diff = "";
    try {
      diff = readFileSync(new URL(`changes/${t.pr}.diff`, import.meta.url), "utf8");
    } catch {
      /* #45 has no diff: too large to show */
    }
    const part = diff.split("diff --git ").find((p) => p.startsWith(`a/${f[0]} `));
    if (!part) continue;
    const lines = part.slice(part.indexOf("\n@@")).split("\n");
    f[1] = lines.filter((l) => l.startsWith("+")).length;
    f[2] = lines.filter((l) => l.startsWith("-")).length;
  }
// What the visitor did, a moment ago.
for (const id of [5, 6]) if (did[id] === "merged") Object.assign(tasks[id - 1], { state: "done", merged: "you", mergedAt: 0.2 });
if (did[7] === "building") tasks[6].state = "building";
if (did[7] === "planning") tasks[6].state = "planning";
const phash = H("policy", 16);
for (const t of tasks) {
  const a = t.age,
    planHash = H("plan" + t.id, 64),
    head = H("head" + t.id),
    pr = t.pr ?? null,
    slug = `masna/${t.id}-${t.title.toLowerCase().replace(/[^a-z]+/g, "-")}`,
    planned = !["plan_review", "planning"].includes(t.state),
    fresh = did[t.id] !== undefined && did[t.id] !== "waiting",
    sentBack = did[t.id] === "sent-back",
    state = sentBack ? "fixing" : t.state;
  await ins("tasks", {
    id: t.id,
    project: P,
    source: "dashboard",
    linear_id: null,
    linear_key: null,
    linear_url: null,
    title: t.title,
    body: t.body,
    body_hash: H(t.body, 64),
    state,
    resume_state: null,
    stuck_reason: null,
    plan: t.plan,
    plan_hash: planHash,
    plan_files: t.files.length
      ? t.files.map((f) => f[0])
      : [
          ["src/bills/reminders.ts", "src/bills/list.tsx"],
          ["src/export/csv.ts", "src/export/button.tsx"],
        ][t.id - 7],
    plan_body_hash: H(t.body, 64),
    approved_by: planned ? me : null,
    approved_via: planned ? "dashboard" : null,
    revise_notes: null,
    fix_rounds: t.id === 6 ? 1 : 0,
    fix_grant: 3,
    findings: t.findings ?? [],
    branch: planned ? slug : null,
    pr_number: pr,
    pr_url: pr ? `https://github.com/you/budget-app/pull/${pr}` : null,
    attempts: 0,
    created_at: ago(a),
    updated_at: ago(fresh ? 0.1 : Math.max(1, a - 40)),
  });
  await ins("task_extras", { task_id: t.id, plan_steps: t.steps, plan_pages: [], deviations: [] });
  await ins("task_workflow", { task_id: t.id, preset: "careful", hash: H("wf", 12), settings });
  ev(a, "task.created", { task: t.id, source: "dashboard", title: t.title, linear: null, workflow: "careful", workflow_hash: H("wf", 12) });
  ev(a - 0.1, "task.planning", { task: t.id, state: "planning" });
  await agent(t.id, "plan", a - 0.1, 1.4, t.plan);
  ev(a - 1.5, "task.planned", { task: t.id, state: "plan_review", files: t.files.length || 2, plan_hash: planHash });
  if (t.state === "planning") {
    ev(0.1, "task.revise_requested", { task: 7, state: "planning", by: me, via: "dashboard" });
    await agent(7, "plan", 0.1, null, "");
  }
  if (!planned) continue;
  if (t.id === 7) {
    ev(0.1, "task.approved", { task: 7, state: "approved", by: me, via: "dashboard", plan_hash: planHash });
    ev(0.1, "task.building", { task: 7, state: "building" });
    await agent(7, "tests", 0.1, null, "");
    continue;
  }
  ev(a - 4, "task.approved", { task: t.id, state: "approved", by: me, via: "dashboard", plan_hash: planHash });
  ev(a - 4.1, "task.building", { task: t.id, state: "building" });
  await agent(t.id, "tests", a - 4.2, 3, "I wrote the tests first. They fail on the code as it is now, as they should.");
  ev(a - 7.3, "task.tests_written", { task: t.id, files: 1, hidden: 0, red: "failed" });
  if (t.state === "building") {
    await agent(t.id, "build", 6, null, "");
    continue;
  }
  await agent(t.id, "build", a - 7.5, 6, "Done as planned. The tests pass.");
  ev(a - 13.5, "task.built", { task: t.id, state: "reviewing", files: t.files.length || 2 });
  await agent(t.id, "test", a - 13.6, 0.3, "Tests passed");
  await agent(t.id, "ci", a - 14, 1, "Local CI (act): `check` passed in 58s.");
  ev(a - 15, "task.local_ci", { task: t.id, note: null, jobs: [{ name: "check", ok: true, seconds: 58, skipped: null, step: null }] });
  if (t.state === "reviewing") {
    await agent(t.id, "review", 2, null, "");
    continue;
  }
  await agent(
    t.id,
    "review",
    a - 15.2,
    1.5,
    t.id === 6
      ? "One problem worth fixing before this merges: a limit below zero is dropped without telling anyone."
      : "The change does what the plan says. No problems found.",
  );
  await agent(
    t.id,
    "challenge",
    a - 17,
    1.2,
    t.id === 6 ? "Agreed on the negative limit: the form shows it as saved. The other two are small." : "Nothing to add.",
  );
  if (t.id === 6) {
    ev(a - 18.3, "task.review_blocked", { task: 6, state: "fixing", blocking: 1 });
    await agent(6, "fix", a - 18.4, 2.5, "A limit below zero is now refused with a message, and the tests cover it.");
    ev(a - 21, "task.fixed", { task: 6, state: "reviewing", round: 1 });
    await agent(6, "test", a - 21.1, 0.3, "Tests passed");
    await agent(6, "review", a - 21.5, 1.2, "The negative limit is fixed and covered by a test. Two small notes are left.");
    await agent(6, "challenge", a - 22.8, 1, "The fix holds. Neither note needs to stop the merge.");
  }
  ev(a - 24, "task.debated", {
    task: t.id,
    challenger: "claude-code",
    agreed: t.id === 6 ? 1 : 0,
    downgraded: t.id === 6 ? 1 : 0,
    contested: 0,
    withdrawn: 0,
    added: 0,
  });
  ev(a - 24.3, "task.pr_opened", { task: t.id, state: "pr_open", pr });
  const names = t.tests ?? [];
  await ins("proof", {
    task_id: t.id,
    commit_sha: head,
    created_at: ago(a - 24.2),
    body: {
      taskId: t.id,
      commit: head,
      receipt: {
        command: "npm test",
        ok: true,
        exitCode: 0,
        seconds: 2.4,
        counts: { passed: t.passed, failed: 0, skipped: 0 },
        changedTests: {
          files: names.length ? [t.id === 6 ? "src/budgets/form.test.tsx" : "src/auth/session.test.ts"] : [],
          names,
          byFile: names.length
            ? [
                {
                  file: t.id === 6 ? "src/budgets/form.test.tsx" : "src/auth/session.test.ts",
                  groups: [{ suite: t.id === 6 ? "editing a budget" : "session", names }],
                },
              ]
            : [],
        },
        tail: "",
        testedTree: H("tree" + t.id),
        changedByTests: [],
      },
      checklist: t.steps.map((s, i) => ({
        step: i + 1,
        text: s,
        status: "done",
        where: [{ file: t.files[Math.min(i === 2 ? 1 : 0, t.files.length - 1)][0], lines: [1, 20], check: { ok: true } }],
        tests: names[i] ? [{ name: names[i], check: { ok: true } }] : [],
      })),
      hasSteps: true,
      deviations: [],
      screenshots: { shots: [], problems: [], notes: [], checked: 0 },
      createdAt: ago(a - 24.2),
    },
  });
  const add = t.files.reduce((s, f) => s + f[1], 0),
    del = t.files.reduce((s, f) => s + f[2], 0),
    needs = t.tier !== "low";
  await ins("decisions", {
    project: P,
    pr,
    head_sha: head,
    base_sha: H("base"),
    policy_hash: phash,
    policy_source: "repo:main:.masna/policy.yml",
    mode: "enforce",
    det_tier: t.tier,
    llm_tier: null,
    final_tier: t.tier,
    verdict: needs ? "needs_human" : "auto_merge",
    reasons: t.reasons,
    tripwires: t.trip ?? [],
    llm: null,
    facts: {
      host: "github",
      repo: "you/budget-app",
      number: pr,
      url: `https://github.com/you/budget-app/pull/${pr}`,
      title: t.title,
      author: "masna-bot[bot]",
      authorIsBot: true,
      isDraft: false,
      state: "open",
      baseRef: "main",
      baseSha: H("base"),
      headSha: head,
      headRef: slug,
      headRepo: "you/budget-app",
      createdAt: ago(a - 24.3),
      labels: [],
      files: t.files.map(([path, additions, deletions, status]) => ({ path, status: status ?? "modified", additions, deletions })),
      additions: add,
      deletions: del,
      checks: "success",
    },
    created_at: ago(a - 25.5),
  });
  ev(a - 25.5, "gate.decision", {
    pr,
    head_sha: head,
    policy_hash: phash,
    final_tier: t.tier,
    verdict: needs ? "needs_human" : "auto_merge",
  });
  await ins("reports", {
    project: P,
    pr,
    channel: "enforce",
    head_sha: head,
    external_id: String(pr),
    verdict: needs ? "pending||waiting for your approval in Masna" : "success||",
    posted_at: ago(a - 25.6),
  });
  if (t.merged) {
    const at = t.mergedAt ?? a - (t.merged === "auto" ? 27 : 60);
    if (t.merged === "you") ev(at + 0.1, "enforce.approved", { pr, sha: head, by: me });
    ev(at, "enforce.merged", {
      pr,
      sha: head,
      policy_hash: phash,
      auto: t.merged === "auto",
      approved_by: t.merged === "you" ? me : null,
      method: "squash",
    });
    await ins("outcomes", {
      project: P,
      pr,
      state: "merged",
      merged_at: ago(at),
      approvals: 0,
      changes_requested: 0,
      reverted: 0,
      revert_pr: null,
      synced_at: ago(Math.max(0, at - 1)),
    });
    ev(Math.max(0, at - 0.5), "task.done", { task: t.id, state: "done", by: "github", pr });
    await ins("merge_watch", {
      project: P,
      pr,
      title: t.title,
      merge_sha: H("m" + pr),
      before_sha: H("base"),
      merged_at: ago(at),
      auto: t.merged === "auto" ? 1 : 0,
      status: t.mergedAt ? "watching" : "clean",
      updated_at: ago(Math.max(0, at - 4)),
    });
    if (!t.mergedAt) ev(at - 4, "revert.clean", { pr, check: null, revert_pr: null, reason: null });
  } else
    await ins("outcomes", {
      project: P,
      pr,
      state: "open",
      merged_at: null,
      approvals: 0,
      changes_requested: 0,
      reverted: 0,
      revert_pr: null,
      synced_at: ago(1),
    });
  if (sentBack) {
    ev(0.1, "task.sent_back", { task: t.id, state: "fixing", by: me, pr, round: 2, note: "Please take another look at this." });
    await agent(t.id, "fix", 0.1, null, "");
  }
}
// What the agent last said is left of its subscription plan, and the week's readings before it.
const hours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
for (const [minutes, used] of [[3600, 8], [2900, 17], [2200, 19], [1500, 22], [300, 26], [3, 29]]) {
  await ins("plan_limits", { runner: "claude-code", span: "week", used, resets_at: hours(104), at: ago(minutes) });
}
await ins("plan_limits", { runner: "claude-code", span: "5h", used: 12, resets_at: hours(4.1), at: ago(3) });
const cur = (k: string, v: string) => ins("cursors", { key: k, value: v });
await cur("enforce:tier:budget-app:low", "on");
await cur("enforce:swept:budget-app", JSON.stringify({ kill: false, tiers: ["low"] }));
await cur("enforce:kill:budget-app", JSON.stringify({ on: false, by: me, at: ago(2000) }));
await cur("enforce:auto:budget-app", JSON.stringify([41, 43, 46]));
evs.sort((a, b) => (a[0] < b[0] ? -1 : 1));
const iso = Date.prototype.toISOString;
for (const [ts, type, p] of evs) {
  Date.prototype.toISOString = () => ts;
  await L.recordEvent(P, type, p);
}
Date.prototype.toISOString = iso;
process.exit(0);
