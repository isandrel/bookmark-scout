/**
 * The part of the AI client that needs the AI SDK: provider factories, model wiring, and the
 * calls. It loads on first use through `loadAIRuntime` in ai-client.ts, so pages that never call
 * AI do not download it, and each provider package loads only when its provider is used. Like
 * every `*.lazy.ts` file it is left out of auto-imports; import it only with `import()`.
 */

import { generateText, type LanguageModel, Output } from 'ai';
import { isKeylessRejection, KEYLESS_REJECTION_HEADER } from './ai-model-list';
import { probeThinkingLevels, withThinkingLevel } from './ai-thinking.lazy';

/**
 * The API key provider packages get for a service used without one: most of them refuse to start
 * without a key, and would otherwise send an empty one. `withoutKeyHeaders` removes every header
 * that carries it, so such a request goes out with no Authorization, x-api-key, or similar header.
 */
const NO_API_KEY_PLACEHOLDER = 'bookmark-scout-no-api-key';

/**
 * `fetch` for a service without an API key: drops the placeholder key's headers from each request
 * and marks a refusal that means the service wants a key (`KEYLESS_REJECTION_HEADER`), which the
 * SDK keeps in its error for `describeAIError`. Header values are never logged or shown.
 */
function withoutKeyHeaders(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  return async (input, init) => {
    const headers = Object.fromEntries(
      [...new Headers(init?.headers)].filter(
        ([, value]) => !value.includes(NO_API_KEY_PLACEHOLDER),
      ),
    );
    const response = await fetch(input, { ...init, headers });
    const url = input instanceof Request ? input.url : String(input);
    if (!isKeylessRejection(response.status, url)) return response;
    const marked = new Headers(response.headers);
    marked.set(KEYLESS_REJECTION_HEADER, 'true');
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: marked,
    });
  };
}

/**
 * A language model for the settings, with the thinking level the user chose for it. `source` names
 * what makes the calls (a tool name) in the AI activity log, which records them when the user
 * turned recording on.
 */
export async function createAIModel(
  input: AISettings,
  source: AIActivitySource = 'ai',
  transport?: typeof globalThis.fetch,
  onDevice?: BuiltinOnDeviceOptions,
): Promise<LanguageModel> {
  const model = await createProviderModel(input, source, transport, onDevice);
  if (!input.thinking) return model;
  const { serviceId, level } = input.thinking;
  return withThinkingLevel(model, level, () =>
    reportThinkingRejected({ serviceId, model: input.model, level }),
  );
}

/** Any valid address: the probe reads each request and never sends it. */
const PROBE_BASE_URL = 'https://probe.invalid/v1';

/** The levels the AI SDK sends for a model (`probeThinkingLevels`). */
export function requestedThinkingLevels({
  provider,
  model,
  baseUrl = PROBE_BASE_URL,
}: Pick<AISettings, 'provider' | 'model' | 'baseUrl'>): Promise<ProbedThinkingLevel[]> {
  const settings = { enabled: true, provider, model, baseUrl, apiKey: '', requiresApiKey: false };
  return probeThinkingLevels((fetch) => createProviderModel(settings, 'ai', fetch));
}

async function createProviderModel(
  input: AISettings,
  source: AIActivitySource,
  /** Sends the requests instead of the logging fetch; see `AIModelRequest.transport`. */
  transport?: typeof globalThis.fetch,
  /** Sessions and logging for the browser's built-in model; see `AIModelRequest.onDevice`. */
  onDevice?: BuiltinOnDeviceOptions,
): Promise<Exclude<LanguageModel, string>> {
  validateAISettings(input);

  const modelId = input.model || getDefaultModel(input.provider);
  const kind = getProviderKind(input.provider);
  const sender =
    transport ?? createLoggingFetch({ source, provider: input.provider, model: modelId });
  // Without a key (validateAISettings let it through), every provider gets the placeholder, and
  // the fetch takes it back out of the request.
  const keyless = !input.apiKey;
  const settings = keyless ? { ...input, apiKey: NO_API_KEY_PLACEHOLDER } : input;
  const fetch = keyless ? withoutKeyHeaders(sender) : sender;

  switch (kind) {
    case 'native':
      return createNativeModel(settings, modelId, fetch);
    case 'chrome_builtin': {
      // On this computer: no request for the logging fetch to see, so each call is logged here.
      const { createBuiltinModel } = await import('./builtin-ai-model.lazy');
      return createBuiltinModel({
        modelId,
        openSession: onDevice?.openSession,
        onCall:
          onDevice?.log ??
          ((call) =>
            void recordOnDeviceActivity({
              ...call,
              source,
              provider: settings.provider,
              model: modelId,
            })),
      });
    }
    case 'ollama': {
      const { createOllama } = await import('ollama-ai-provider-v2');
      const ollama = createOllama({
        baseURL: settings.baseUrl || getProviderBaseUrl(settings.provider),
        headers: settings.extraHeaders,
        fetch,
      });
      return ollama(modelId);
    }
    case 'anthropic_compatible': {
      const { createAnthropic } = await import('@ai-sdk/anthropic');
      const compatible = createAnthropic({
        apiKey: settings.apiKey,
        baseURL: settings.baseUrl || getProviderBaseUrl(settings.provider),
        headers: { ...ANTHROPIC_BROWSER_ACCESS_HEADER, ...settings.extraHeaders },
        fetch,
      });
      return compatible(modelId);
    }
    case 'openai_compatible': {
      const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible');
      // Chat Completions is the API that OpenAI-compatible servers share; the OpenAI package
      // would call OpenAI's own Responses API, which most of them do not implement.
      const compatible = createOpenAICompatible({
        name: settings.provider,
        apiKey: settings.apiKey,
        baseURL: settings.baseUrl || getProviderBaseUrl(settings.provider) || '',
        headers: settings.extraHeaders,
        // Send the JSON schema as response_format so structured results parse; without it the
        // schema is dropped and models answer in prose.
        supportsStructuredOutputs: true,
        fetch,
      });
      return compatible.chatModel(modelId);
    }
    default:
      throw new Error(`Unsupported provider kind: ${kind satisfies never}`);
  }
}

/**
 * A structured answer from the model for `request.settings`, behind `generateAIObject` in
 * ai-client.ts: `generateText` with an object output (AI SDK 7 deprecates `generateObject`). The
 * schema still reaches the model as the JSON response format (the built-in model's
 * `responseConstraint`), and an answer that does not fit it throws `NoObjectGeneratedError`.
 * Named apart from it: a chunk keeps its exports' names, and the auto-import scan reads a
 * surviving auto-import name as a missed import.
 */
export async function requestAIObject<T>(request: AIObjectRequest<T>): Promise<{ object: T }> {
  const { settings, source, transport, onDevice, schema, system, ...options } = request;
  const { output } = await generateText({
    ...options,
    instructions: system,
    output: Output.object({ schema }),
    model: await createAIModel(settings, source, transport, onDevice),
  });
  return { object: output };
}

/** `generateText` on the model for `request.settings`, for Verify Service's one-word prompt. */
export async function requestAIText(request: AITextRequest): Promise<{ text: string }> {
  const { settings, source, transport, onDevice, ...prompt } = request;
  const { text } = await generateText({
    ...prompt,
    // Its answer is one word within a tiny output limit, which thinking would use up.
    model: await createProviderModel(settings, source, transport, onDevice),
  });
  return { text };
}

/**
 * Native SDKs use their own endpoint unless the user configured a Base URL; extra headers always
 * apply so Verify Service and real calls hit the same configured endpoint.
 */
function nativeProviderOptions(settings: AISettings, fetch: typeof globalThis.fetch) {
  return {
    apiKey: settings.apiKey,
    baseURL: settings.baseUrl || undefined,
    headers: settings.extraHeaders,
    fetch,
  };
}

const optionValue = (settings: AISettings, field: AIProviderExtraField) =>
  settings.providerOptions?.[field]?.trim() || undefined;

async function createNativeModel(
  settings: AISettings,
  modelId: string,
  fetch: typeof globalThis.fetch,
): Promise<Exclude<LanguageModel, string>> {
  switch (settings.provider) {
    case 'openai': {
      const { createOpenAI } = await import('@ai-sdk/openai');
      const openai = createOpenAI({
        ...nativeProviderOptions(settings, fetch),
        organization: optionValue(settings, 'organization'),
        project: optionValue(settings, 'project'),
      });
      return openai(modelId);
    }
    case 'anthropic': {
      const { createAnthropic } = await import('@ai-sdk/anthropic');
      const anthropic = createAnthropic({
        ...nativeProviderOptions(settings, fetch),
        // Without it, Anthropic rejects requests that come from a browser origin.
        headers: { ...ANTHROPIC_BROWSER_ACCESS_HEADER, ...settings.extraHeaders },
      });
      return anthropic(modelId);
    }
    case 'xai': {
      const { createXai } = await import('@ai-sdk/xai');
      return createXai(nativeProviderOptions(settings, fetch))(modelId);
    }
    case 'azure': {
      const { createAzure } = await import('@ai-sdk/azure');
      // The model id is the deployment name; a Base URL, when set, replaces the resource name.
      const azure = createAzure({
        ...nativeProviderOptions(settings, fetch),
        resourceName: settings.baseUrl ? undefined : optionValue(settings, 'resourceName'),
        apiVersion: optionValue(settings, 'apiVersion'),
      });
      return azure(modelId);
    }
    case 'google': {
      const { createGoogleGenerativeAI } = await import('@ai-sdk/google');
      return createGoogleGenerativeAI(nativeProviderOptions(settings, fetch))(modelId);
    }
    case 'groq': {
      const { createGroq } = await import('@ai-sdk/groq');
      return createGroq(nativeProviderOptions(settings, fetch))(modelId);
    }
    case 'mistral': {
      const { createMistral } = await import('@ai-sdk/mistral');
      return createMistral(nativeProviderOptions(settings, fetch))(modelId);
    }
    case 'deepseek': {
      const { createDeepSeek } = await import('@ai-sdk/deepseek');
      return createDeepSeek(nativeProviderOptions(settings, fetch))(modelId);
    }
    default:
      return createCompatibleFallback(settings, modelId, fetch);
  }
}

async function createCompatibleFallback(
  settings: AISettings,
  modelId: string,
  fetch: typeof globalThis.fetch,
): Promise<Exclude<LanguageModel, string>> {
  const { createOpenAI } = await import('@ai-sdk/openai');
  const compatible = createOpenAI({
    apiKey: settings.apiKey,
    baseURL: settings.baseUrl || getProviderBaseUrl(settings.provider),
    headers: settings.extraHeaders,
    fetch,
  });
  return compatible(modelId);
}
