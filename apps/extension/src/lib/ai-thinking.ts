/**
 * Thinking effort: how much a model thinks before it answers. Which levels a model offers is never
 * listed here, so a new model needs no change: it comes from the provider's model list where that
 * reports it (`ReportedThinking`), and from what the AI SDK sends for each level
 * (`probeThinkingLevels` in services/ai-thinking.lazy.ts).
 */
import { z } from 'zod';

/** The AI SDK's levels, least to most; its `provider-default` is no choice at all here. */
export const THINKING_LEVELS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const;

export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

export const thinkingLevelSchema = z.enum(THINKING_LEVELS);

export const THINKING_CONFIG = readConfig(
  'ai/thinking',
  z.strictObject({
    rejected_statuses: z.array(z.number().int().positive()).min(1),
    on_level: thinkingLevelSchema.exclude(['none']),
  }),
);

/** What a provider's model list says about one model's thinking; an absent field is unknown. */
export const reportedThinkingSchema = z.object({
  /** The levels it accepts besides off; empty when there is nothing to choose. */
  levels: z.array(thinkingLevelSchema).optional(),
  /** Whether thinking can be turned off. */
  off: z.boolean().optional(),
  /** Thinking is only on or off, with no levels between. */
  toggle: z.boolean().optional(),
});

export type ReportedThinking = z.infer<typeof reportedThinkingSchema>;

/** The user's choice for one model, and whether the provider refused it since. */
export const thinkingChoiceSchema = z.object({
  level: thinkingLevelSchema,
  rejected: z.boolean().optional(),
});

/** A level the AI SDK sends for a model, and whether its request names it (or sets a budget). */
export type ProbedThinkingLevel = { level: ThinkingLevel; named: boolean };

/** The levels to offer, least to most; `toggle` when the one besides off only means "on". */
export type ThinkingOptions = { levels: ThinkingLevel[]; toggle: boolean };

const LEVEL_LABELS: Record<ThinkingLevel, MessageKey> = {
  none: 'thinking_none',
  minimal: 'thinking_minimal',
  low: 'thinking_low',
  medium: 'thinking_medium',
  high: 'thinking_high',
  xhigh: 'thinking_xhigh',
  max: 'thinking_max',
};

/** A level's name; for a model that offers only on and off, any level but off is "On". */
export function getThinkingLevelLabel(level: ThinkingLevel, toggle = false): string {
  return t(toggle && level !== 'none' ? 'thinking_on' : LEVEL_LABELS[level]);
}

export const isThinkingLevel = (value: unknown): value is ThinkingLevel =>
  (THINKING_LEVELS as readonly unknown[]).includes(value);

/**
 * The levels to offer for a model: those the AI SDK can send (`probed`), narrowed to what the
 * provider's list reports. Off is offered only where the list allows it or, for a list that does
 * not say, where the SDK knows the provider's models (`sdkKnowsOff`): newer models often refuse it.
 */
export function thinkingOptions(
  probed: readonly ProbedThinkingLevel[],
  reported: ReportedThinking | undefined,
  sdkKnowsOff: boolean,
): ThinkingOptions {
  const off = probed.some(({ level }) => level === 'none') && (reported?.off ?? sdkKnowsOff);
  const thinking = probed.filter(({ level }) => level !== 'none');
  const offered = reported?.toggle
    ? thinking.filter(({ level }) => level === THINKING_CONFIG.on_level)
    : thinking.filter(({ level }) => reported?.levels?.includes(level) ?? true);
  return {
    levels: [...(off ? (['none'] as const) : []), ...offered.map(({ level }) => level)],
    toggle: reported?.toggle === true || (offered.length === 1 && !offered[0].named),
  };
}
