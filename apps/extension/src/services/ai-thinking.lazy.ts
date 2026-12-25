/**
 * Thinking effort where the AI SDK is needed: sending the chosen level, and finding out which
 * levels the SDK sends for a model. Like every `*.lazy.ts` file it is left out of auto-imports;
 * import it only with `import()` or from another lazy module.
 */
import {
  APICallError,
  type LanguageModel,
  type LanguageModelMiddleware,
  wrapLanguageModel,
} from 'ai';

type SDKModel = Parameters<typeof wrapLanguageModel>[0]['model'];

/** A failed request a refused level can explain; an error without a status never got an answer. */
const mayBeRejectedLevel = (error: unknown) =>
  APICallError.isInstance(error) &&
  error.statusCode !== undefined &&
  THINKING_CONFIG.rejected_statuses.includes(error.statusCode);

/**
 * `model` with `level` sent on every call. When the provider refuses a call, it goes out once more
 * with the provider's default; if that works, the level was the reason and `onRejected` runs.
 */
export function withThinkingLevel(
  model: SDKModel,
  level: ThinkingLevel,
  onRejected: () => void,
): LanguageModel {
  const retryWithDefault = async <T>(call: () => PromiseLike<T>, retry: () => PromiseLike<T>) => {
    try {
      return await call();
    } catch (error) {
      if (!mayBeRejectedLevel(error)) throw error;
      const result = await retry();
      onRejected();
      return result;
    }
  };
  const middleware: LanguageModelMiddleware = {
    transformParams: async ({ params }) => ({ ...params, reasoning: level }),
    wrapGenerate: ({ doGenerate, params, model: inner }) =>
      retryWithDefault(doGenerate, () => inner.doGenerate({ ...params, reasoning: undefined })),
    wrapStream: ({ doStream, params, model: inner }) =>
      retryWithDefault(doStream, () => inner.doStream({ ...params, reasoning: undefined })),
  };
  return wrapLanguageModel({ model, middleware });
}

/**
 * The levels the AI SDK really sends for a model, without a network request: each level's request
 * is built and compared. The SDK rounds a level the model lacks to a near one, so levels with the
 * same request are one level, and one that changes nothing is not supported. `createModel` builds
 * the model around the given fetch, which records the request and refuses to send it.
 */
export async function probeThinkingLevels(
  createModel: (fetch: typeof globalThis.fetch) => Promise<LanguageModel>,
): Promise<ProbedThinkingLevel[]> {
  let sent: string | undefined;
  const model = await createModel(async (_input, init) => {
    sent = String(init?.body);
    throw new TypeError('Not sent: only the request is read');
  });
  // A model id names a model of the AI Gateway, which no service uses.
  if (typeof model === 'string') return [];
  const requestFor = async (reasoning?: ThinkingLevel) => {
    sent = undefined;
    const prompt = [{ role: 'user' as const, content: [{ type: 'text' as const, text: '-' }] }];
    await Promise.resolve(model.doGenerate({ prompt, reasoning })).catch(() => undefined);
    return sent;
  };
  const withoutLevel = await requestFor();
  const levelsByRequest = new Map<string, ThinkingLevel[]>();
  for (const level of THINKING_LEVELS) {
    const request = await requestFor(level);
    if (request === undefined || request === withoutLevel) continue;
    levelsByRequest.set(request, [...(levelsByRequest.get(request) ?? []), level]);
  }
  return [...levelsByRequest].map(([request, levels]) => {
    const named = levels.find((level) => request.includes(JSON.stringify(level)));
    return { level: named ?? levels[0], named: named !== undefined };
  });
}
