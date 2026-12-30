// The specialist reviewers that come with Masna. A policy may name these or its own.

export const BUILTIN_LENSES: Record<string, { name: string; focus: string }> = {
  security: { name: 'Security', focus: 'security: missing permission checks, unsafe input, injection, leaked secrets, weak authentication and risky new dependencies' },
  'edge-cases': { name: 'Edge cases', focus: 'edge cases: empty or very large input, errors and timeouts, retries, partial failure, two things happening at once, and an action that breaks a rule the code already applies (statuses, permissions, dates and limits)' },
  simplicity: { name: 'Simplicity', focus: 'simplicity: duplicated code, rebuilding what the repository already has, needless layers and dead code' },
  tests: { name: 'Tests', focus: 'tests: changed behaviour with no test, and tests that would still pass if the code were broken' },
  ux: { name: 'UX', focus: 'the experience of the person using it: unclear messages, missing loading, empty and error states, and keyboard use' },
};
