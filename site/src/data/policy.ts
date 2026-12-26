// Six example pull requests, the example policy they are judged by, and the rules that judge them.
// The same order as Masna's own gate: tripwires, then the path's tier, then the size limit.

export interface PullRequest {
  n: number;
  title: string;
  file: string;
  lines: number;
  rule: "docs" | "tests" | "app-code";
  tripwire?: string;
}

export interface Policy {
  app: string;
  max: string;
  low: string;
  medium: string;
}

export interface Verdict {
  needsYou: boolean;
  why: string;
}

export const pullRequests: PullRequest[] = [
  { n: 41, title: "Fix typos in the setup guide", file: "docs/setup.md", lines: 12, rule: "docs" },
  { n: 42, title: "Refresh the session token", file: "src/auth/session.ts", lines: 9, rule: "app-code", tripwire: "src/auth" },
  { n: 43, title: "Add tests for date parsing", file: "src/dates.test.ts", lines: 86, rule: "tests" },
  { n: 44, title: "Let people edit budget limits", file: "src/budgets/form.tsx", lines: 140, rule: "app-code" },
  { n: 45, title: "Rewrite the getting started guide", file: "docs/getting-started.md", lines: 420, rule: "docs" },
  { n: 46, title: "Update the FAQ", file: "docs/faq.md", lines: 30, rule: "docs" },
];

export const startingPolicy: Readonly<Policy> = { app: "medium", max: "200", low: "auto", medium: "human" };

const touches = { docs: "It only touches docs", tests: "It only touches tests", "app-code": "It is app code" };

export function judge(pr: PullRequest, policy: Policy): Verdict {
  if (pr.tripwire) return { needsYou: true, why: `It touches ${pr.tripwire}, a tripwire. Size doesn't matter.` };

  let tier = pr.rule === "app-code" ? policy.app : "low";
  let why = `${touches[pr.rule]}, ${tier} risk by your rules.`;
  if (tier === "low" && pr.lines > Number(policy.max)) {
    tier = "medium";
    why = `${pr.lines} lines is over your ${policy.max}-line limit for low risk, so it counts as medium.`;
  }
  if (tier === "high") return { needsYou: true, why: `${why} High always needs you.` };

  const needsYou = (tier === "low" ? policy.low : policy.medium) !== "auto";
  return { needsYou, why: needsYou ? `${why} You kept ${tier} for a person.` : why };
}
