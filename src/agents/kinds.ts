// The coding agents a project can pick, and what each one is called and signs in with.

export const AGENT_KINDS = ['claude-code', 'codex', 'opencode'] as const;
export type AgentKind = (typeof AGENT_KINDS)[number];

export const AGENT_NAME: Record<AgentKind, string> = { 'claude-code': 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };

/** The env var an agent signs in with unless the project names another. */
export const DEFAULT_CREDENTIAL: Record<AgentKind, string> = { 'claude-code': 'CLAUDE_CODE_OAUTH_TOKEN', codex: 'OPENAI_API_KEY', opencode: 'OPENCODE_API_KEY' };

/**
 * How hard a model can be asked to think, per agent: the levels every current model of that agent takes.
 * OpenCode names its own per model, so none are offered for it.
 */
export const AGENT_EFFORTS: Record<AgentKind, string[]> = {
  'claude-code': ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['low', 'medium', 'high', 'xhigh'],
  opencode: [],
};

/**
 * Free models on OpenCode's own service. They need no key (with none set, OpenCode offers only these),
 * and a reported cost of 0 is their real price.
 */
export const isFreeOpenCodeModel = (model: string): boolean => /^opencode\/(.+-free|big-pickle)$/.test(model);

export function isAgentKind(v: unknown): v is AgentKind {
  return typeof v === 'string' && (AGENT_KINDS as readonly string[]).includes(v);
}

/** What a tool runs when no model is picked, with the sign-in it was asked with. */
export interface AgentDefault {
  model: string;
  name: string;
  effort: string | null;
}
export type AgentDefaults = Partial<Record<'claude-code' | 'codex', AgentDefault>>;
