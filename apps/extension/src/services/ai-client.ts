/**
 * Shared AI client for multi-provider support: settings, checks, and the calls every AI feature
 * makes. The AI SDK itself (provider factories and model wiring) lives in ai-client.lazy.ts and
 * loads on the first AI call, so pages and users that never use AI do not download or parse it.
 */

import { z } from 'zod';

const verifyConfig = readConfig(
  'ai/verify',
  z.strictObject({
    fallback_prompt: z.string().min(1),
    fallback_max_output_tokens: z.number().int().positive(),
  }),
);

export type AIProvider =
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'groq'
  | 'mistral'
  | 'deepseek'
  | 'xai'
  | 'azure'
  | 'openrouter'
  | 'ollama'
  | 'cliproxyapi'
  | 'custom'
  // Any other id from the bundled models.dev provider catalog.
  | (string & {});

export type AISettings = {
  enabled: boolean;
  provider: AIProvider;
  model: string;
  apiKey: string;
  baseUrl?: string;
  extraHeaders?: Record<string, string>;
  /** Provider-specific connection fields such as OpenAI's organization or Azure's resource. */
  providerOptions?: Partial<Record<AIProviderExtraField, string>>;
  /**
   * Whether calls need `apiKey`; absent means the provider's default. Off sends requests with no
   * key header at all (`serviceRequiresApiKey`).
   */
  requiresApiKey?: boolean;
  /** The thinking level the user chose for the model; absent leaves it to the provider. */
  thinking?: { serviceId: string; level: ThinkingLevel };
};

export type DetectedAIModel = {
  id: string;
  name: string;
  /** What the provider's list says about the model's thinking, where it says anything. */
  thinking?: ReportedThinking;
};

/** One model call: the service to use and what makes the call, named in the AI activity log. */
type AIModelRequest = {
  settings: AISettings;
  source: AIActivitySource;
  /**
   * Sends the provider requests instead of the logging fetch, for a context without the storage
   * and permissions APIs (Chrome's offscreen document). It must hand them to code that does use
   * the logging fetch, as quick save's AI host page does through the background.
   */
  transport?: typeof fetch;
  /** For the browser's built-in model; see `BuiltinOnDeviceOptions`. */
  onDevice?: BuiltinOnDeviceOptions;
};

/**
 * How a call to the browser's built-in model runs where storage is out of reach (quick save's AI
 * host page): its sessions (a copy of a warm one) and where its activity log entry goes (to the
 * background, which records it). Without them, each call gets a fresh session and records itself.
 */
export type BuiltinOnDeviceOptions = {
  openSession?: BuiltinSessionOpener;
  log?: (call: BuiltinModelCall) => void;
};

export type AIObjectRequest<T> = AIModelRequest & {
  schema: z.ZodType<T>;
  system: string;
  prompt: string;
  /** Stops the call, such as after a time limit. */
  abortSignal?: AbortSignal;
};

export type AITextRequest = AIModelRequest & {
  prompt: string;
  maxOutputTokens?: number;
};

/**
 * The AI SDK and provider factories, loaded on first use. Import the lazy module only through
 * here or another lazy module, never statically from code every page loads.
 */
function loadAIRuntime() {
  return import('./ai-client.lazy');
}

/** A structured answer from the service in `request.settings`, checked against `schema`. */
export async function generateAIObject<T>(request: AIObjectRequest<T>): Promise<{ object: T }> {
  const runtime = await loadAIRuntime();
  return runtime.requestAIObject(request);
}

/**
 * The thinking levels to offer for a service's model, from what the provider's model list reports
 * and what the AI SDK sends for it. Makes no network request and needs no API key.
 */
export async function getThinkingOptions(
  { provider, model, baseUrl }: Pick<AISettings, 'provider' | 'model' | 'baseUrl'>,
  reported: ReportedThinking | undefined,
): Promise<ThinkingOptions> {
  if (!model || isBuiltinProvider(provider)) return { levels: [], toggle: false };
  const runtime = await loadAIRuntime();
  const probed = await runtime.requestedThinkingLevels({ provider, model, baseUrl });
  return thinkingOptions(probed, reported, sdkKnowsThinkingOff(provider));
}

export function validateAISettings(settings: AISettings): void {
  if (!settings.enabled) {
    throw new Error(t('ai_featuresDisabled'));
  }

  if ((settings.requiresApiKey ?? providerRequiresApiKey(settings.provider)) && !settings.apiKey) {
    throw new Error(t('error_aiApiKeyRequired'));
  }

  if (!settings.model) {
    throw new Error(t('error_aiModelRequired'));
  }
}

export type AIServiceCheck = {
  /** Models the provider listed; empty when it has no model list and a test prompt was used. */
  models: DetectedAIModel[];
  /** Whether the selected model is in the list; undefined when there was no list to check. */
  modelListed?: boolean;
  /** The provider rate-limited the check: it is reachable and the key is accepted. */
  rateLimited?: boolean;
};

/**
 * Checks that the provider is reachable and accepts the key by listing its models, which costs
 * nothing, then whether the selected model is offered. Providers without a model list fall back
 * to a one-word prompt.
 */
export async function verifyAIService(settings: AISettings): Promise<AIServiceCheck> {
  if (getProviderModelListStyle(settings.provider) === 'none') {
    const runtime = await loadAIRuntime();
    await runtime.requestAIText({
      settings,
      source: 'verifyService',
      maxOutputTokens: verifyConfig.fallback_max_output_tokens,
      prompt: verifyConfig.fallback_prompt,
    });
    return { models: [] };
  }
  try {
    const models = await listProviderModels(settings, { source: 'verifyService' });
    return { models, modelListed: models.some((model) => model.id === settings.model) };
  } catch (error) {
    if (error instanceof AIConnectionError && error.code === 'rate_limited') {
      return { models: [], rateLimited: true };
    }
    throw error;
  }
}
