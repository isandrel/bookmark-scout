/**
 * The rules for what a local AI agent may do without asking, by kind of action
 * (`config/ai/agent-rules.toml`): which kinds there are, which kind an action is, and what the user's
 * choice of "Approval for changes" does with each (`agentBridgeApproval`, with the user's own rules in
 * `agentBridgeRules`). They are plain rules decided in code; no AI judges a call. What a call would
 * change (how many items, in which folders) is checked in `services/agent-rule-check.ts`.
 */
import { z } from 'zod';

export const AGENT_RULE_KINDS = [
  'lookUp',
  'readPages',
  'export',
  'save',
  'edit',
  'move',
  'addTags',
  'replaceTags',
  'delete',
  'undo',
  'import',
  'searches',
  'smartRules',
  'tools',
  'settings',
] as const;

export type AgentRuleKind = (typeof AGENT_RULE_KINDS)[number];

export type AgentRule = z.infer<typeof agentRuleSchema>;

export type AgentRules = Record<AgentRuleKind, AgentRule>;

const kindSchema = z.enum(AGENT_RULE_KINDS);
const presetSchema = z.record(kindSchema, agentRuleSchema);

const rulesConfig = readConfig(
  'ai/agent-rules',
  z.strictObject({
    kinds: z.record(kindSchema, z.array(z.string().min(1))),
    presets: z.strictObject({ ask: presetSchema, auto: presetSchema, bypass: presetSchema }),
  }),
);

/** The kinds that only look things up; the rest change something. */
export const AGENT_READ_KINDS: readonly AgentRuleKind[] = ['lookUp', 'readPages', 'export'];

/** Every kind an action can be, by its id; none for one no kind names (`lookUp` for a lookup). */
export function agentRuleKindsOf(actionId: string): AgentRuleKind[] {
  return AGENT_RULE_KINDS.filter((kind) => rulesConfig.kinds[kind].includes(actionId));
}

/** What the user's settings do with each kind of action. */
export function agentRules(
  settings: Pick<Settings, 'agentBridgeApproval' | 'agentBridgeRules'>,
): AgentRules {
  const { agentBridgeApproval: approval, agentBridgeRules: own } = settings;
  if (approval !== 'custom') return rulesConfig.presets[approval];
  const { ask } = rulesConfig.presets;
  return Object.fromEntries(
    AGENT_RULE_KINDS.map((kind) => [kind, own[kind] ?? ask[kind]]),
  ) as AgentRules;
}
