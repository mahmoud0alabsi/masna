// The coding agents a project can pick, and what each one is called and signs in with.

export const AGENT_KINDS = ['claude-code', 'codex', 'opencode'] as const;
export type AgentKind = (typeof AGENT_KINDS)[number];

export const AGENT_NAME: Record<AgentKind, string> = { 'claude-code': 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };

/** The env var an agent signs in with unless the project names another. */
export const DEFAULT_CREDENTIAL: Record<AgentKind, string> = { 'claude-code': 'CLAUDE_CODE_OAUTH_TOKEN', codex: 'OPENAI_API_KEY', opencode: 'OPENCODE_API_KEY' };

export function isAgentKind(v: unknown): v is AgentKind {
  return typeof v === 'string' && (AGENT_KINDS as readonly string[]).includes(v);
}
