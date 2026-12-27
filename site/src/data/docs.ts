// The docs: what the sidebar lists, and the steps of a task that pages belong to.
const page = (label: string, slug: string) => ({ label, slug: `docs/${slug}` });

export const sidebar = [
  {
    label: "Start",
    items: [{ label: "Overview", slug: "docs" }, page("What is Masna", "start/what-is-masna"), page("Install", "start/install"), page("Your first task", "start/first-task")],
  },
  {
    label: "Concepts",
    items: [
      page("How a task runs", "concepts/how-a-task-runs"),
      page("Reviewing from the Inbox", "concepts/review"),
      page("Workflows", "concepts/workflows"),
      page("The merge gate", "concepts/merge-gate"),
    ],
  },
  {
    label: "Guides",
    items: [
      page("Projects and stacks", "guides/projects"),
      page("Connect GitHub", "guides/github"),
      page("Linear", "guides/linear"),
      page("GitHub boards", "guides/boards"),
      page("Your rules and memory", "guides/rules"),
      page("Auto-merge", "guides/auto-merge"),
      page("Agents and models", "guides/agents"),
      page("Costs and usage", "guides/costs"),
      page("The desktop app", "guides/desktop"),
      page("Run with Docker", "guides/docker"),
      page("The GitHub App by hand", "guides/github-app-by-hand"),
      page("Running it for a team", "guides/team"),
    ],
  },
  {
    label: "Reference",
    items: [
      page("Commands", "reference/cli"),
      page("masna.yml", "reference/masna-yml"),
      page("policy.yml", "reference/policy-yml"),
      page("Home folder and secrets", "reference/secrets"),
    ],
  },
  {
    label: "Help",
    items: [
      page("Troubleshooting", "help/troubleshooting"),
      page("Privacy and data", "help/privacy"),
      page("New versions", "help/update"),
      page("Uninstall", "help/uninstall"),
    ],
  },
];

/** The line a task moves along. `pages` are the docs that show the step lit at their top. */
export const stations = [
  { id: "request", name: "Request", who: "you", by: "You", text: "Write what you want.", href: "concepts/how-a-task-runs/", pages: ["guides/linear", "guides/boards"] },
  { id: "plan", name: "Plan", who: "you", by: "You approve", text: "Agree before any code.", href: "concepts/workflows/#plan", pages: ["concepts/workflows", "guides/rules"] },
  { id: "build", name: "Build", who: "agent", by: "Agent", text: "In its own container.", href: "guides/agents/", pages: ["guides/agents"] },
  { id: "review", name: "Review", who: "agent", by: "Agents", text: "Findings get fixed.", href: "concepts/review/", pages: ["concepts/review"] },
  { id: "gate", name: "Gate", who: "masna", by: "Masna", text: "Your rules decide.", href: "concepts/merge-gate/", pages: ["concepts/merge-gate"] },
  { id: "main", name: "Merge", who: "masna", by: "You or Masna", text: "Then main is watched.", href: "guides/auto-merge/", pages: ["guides/auto-merge"] },
];
