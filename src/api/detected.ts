// What the tools in a project's agent image report, asked with the sign-in that project's runs use.

import type { AgentSignIns, Detected } from '../agents/catalog.ts';
import type { AgentKind } from '../agents/kinds.ts';
import { agentFor, agentSettings, type ProjectConfig } from '../config.ts';
import type { ApiDeps } from './views.ts';

export function detectedFor(d: ApiDeps, p: ProjectConfig): Detected | null {
  if (!d.detected) return null;
  const env = d.env ?? process.env;
  const signIn = (kind: AgentKind): Record<string, string> => {
    const name = agentFor(p, 'build', kind).credentialEnv;
    const value = env[name];
    return value ? { [name]: value } : {};
  };
  const signIns: AgentSignIns = { claude: signIn('claude-code'), codex: signIn('codex') };
  return d.detected(agentSettings(p).image, signIns);
}
