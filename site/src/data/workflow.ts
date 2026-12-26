// The steps a task can go through and which of them each preset runs. A string is the note shown on
// the step: how many tries it gets, or when it runs. Same as docs/figures/workflow-presets.

export type Who = "you" | "agent" | "masna";

export const steps: { name: string; who: Who }[] = [
  { name: "Plan", who: "agent" },
  { name: "You approve", who: "you" },
  { name: "Build and test", who: "agent" },
  { name: "CI on your machine", who: "masna" },
  { name: "Review", who: "agent" },
  { name: "Second reviewer", who: "agent" },
  { name: "Fix rounds", who: "agent" },
  { name: "Open the PR", who: "masna" },
  { name: "Fix PR comments", who: "agent" },
  { name: "Fix failing CI", who: "agent" },
];

const on = true;
const off = false;

export const presets: Record<string, (boolean | string)[]> = {
  Standard: [on, on, on, off, on, off, "2x", on, off, "2x"],
  Careful: [on, on, on, on, on, on, "3x", on, on, "3x"],
  Fast: [on, "if risky", on, off, on, off, "1x", on, off, "1x"],
  "Review only": [off, off, off, off, on, on, off, off, off, off],
};
