/**
 * Remembers that a provider refused a thinking level. The model call may run in the AI host page,
 * which has no storage, so every page reports to the background, which marks the choice.
 */
import { z } from 'zod';

const THINKING_REJECTED_MESSAGE = 'ai-thinking-rejected';

const thinkingRejectedSchema = z.object({
  type: z.literal(THINKING_REJECTED_MESSAGE),
  serviceId: z.string().min(1),
  model: z.string().min(1),
  level: thinkingLevelSchema,
});

export type ThinkingRejection = Omit<z.infer<typeof thinkingRejectedSchema>, 'type'>;

export function reportThinkingRejected(rejection: ThinkingRejection): void {
  const message = { type: THINKING_REJECTED_MESSAGE, ...rejection };
  void browser.runtime.sendMessage(message).catch(() => undefined);
}

/** The background's side: marks the reported choice, so it is not sent again. */
export function registerThinkingRejections(): void {
  browser.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== browser.runtime.id) return undefined;
    const parsed = thinkingRejectedSchema.safeParse(message);
    if (!parsed.success) return undefined;
    const { serviceId, model, level } = parsed.data;
    void markThinkingRejected(serviceId, model, level);
    return undefined;
  });
}
