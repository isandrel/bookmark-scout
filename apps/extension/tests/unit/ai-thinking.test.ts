/**
 * Thinking effort: which levels a model offers (from the provider's model list and from what the
 * AI SDK sends), the level each call carries, and the retry when a provider refuses it.
 * [mocked provider contract]: requests are stubbed, so no live provider is proven here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { z } from 'zod';
import { setLanguage } from '@/hooks/use-i18n';
import {
  addAIService,
  duplicateAIService,
  getAIServicesState,
  setAIServiceThinking,
} from '@/lib/ai-services-storage';
import { saveSettings } from '@/lib/settings-storage';
import { type AISettings, getThinkingOptions } from '@/services/ai-client';
import { requestAIObject, requestAIText } from '@/services/ai-client.lazy';
import { parseModelPage } from '@/services/ai-model-list';
import { buildAISettingsFromService } from '@/services/ai-settings';
import { registerThinkingRejections } from '@/services/ai-thinking';

const fetchMock = vi.fn<typeof fetch>();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const answer = (content: string) =>
  json({
    id: 'chat',
    model: 'm',
    choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
  });

const sentEfforts = () =>
  fetchMock.mock.calls.map(
    ([, init]) =>
      (JSON.parse(String(init?.body)) as { reasoning_effort?: string }).reasoning_effort,
  );

/** A saved service whose endpoint speaks Chat Completions, needing no key. */
const customService = () => addAIService('custom', 'Proxy');

const currentService = async (id: string) =>
  (await getAIServicesState()).services.find((service) => service.id === id);

const settingsOf = async (id: string): Promise<AISettings> => {
  const service = await currentService(id);
  if (!service) throw new Error('No such service');
  return buildAISettingsFromService(service, true);
};

const ask = (settings: AISettings) =>
  requestAIObject({
    settings,
    source: 'autoTagging',
    schema: z.object({ ok: z.boolean() }),
    system: 's',
    prompt: 'p',
  });

beforeEach(async () => {
  fakeBrowser.reset();
  await saveSettings({ language: 'en' });
  setLanguage('en');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe('levels offered', () => {
  const options = (
    provider: string,
    model: string,
    reported?: Parameters<typeof getThinkingOptions>[1],
  ) => getThinkingOptions({ provider, model, baseUrl: undefined }, reported);

  it('offers every level but off for a model id nobody knows on a compatible endpoint', async () => {
    expect(await options('custom', 'released-tomorrow')).toEqual({
      levels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
      toggle: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('offers nothing for a model that does not think, the built-in model, or no model', async () => {
    const nothing = { levels: [], toggle: false };
    expect(await options('openai', 'gpt-4o-mini')).toEqual(nothing);
    expect(await options('chrome_builtin', 'gemini-nano')).toEqual(nothing);
    expect(await options('custom', '')).toEqual(nothing);
    expect(await options('custom', 'x', { levels: [], off: false })).toEqual(nothing);
  });

  it('offers one entry for levels the SDK sends as the same request', async () => {
    const { levels } = await options('openai', 'gpt-5');
    expect(levels).toEqual(['minimal', 'low', 'medium', 'high']);
  });

  it('offers only On for Ollama, which has no levels', async () => {
    const { levels, toggle } = await options('ollama', 'qwen3');
    expect(toggle).toBe(true);
    expect(levels).toHaveLength(1);
    expect(levels).not.toContain('none');
  });

  it('offers off for Claude only when the model list allows it', async () => {
    expect((await options('anthropic', 'claude-opus-5-6')).levels).not.toContain('none');
    const reported = { levels: ['low', 'high'] as const, off: true };
    expect(
      await options('anthropic', 'claude-x', { ...reported, levels: ['low', 'high'] }),
    ).toEqual({ levels: ['none', 'low', 'high'], toggle: false });
  });

  it('narrows to the levels the list reports, or to on and off', async () => {
    expect(await options('openrouter', 'a/b', { levels: ['high', 'max'], off: false })).toEqual({
      levels: ['high', 'max'],
      toggle: false,
    });
    expect(await options('openrouter', 'a/b', { off: true, toggle: true })).toEqual({
      levels: ['none', 'medium'],
      toggle: true,
    });
  });
});

describe('what model lists report', () => {
  const url = new URL('https://api.example.test/v1/models');
  const thinkingOf = (style: 'openai' | 'anthropic' | 'google', item: object) => {
    const list =
      style === 'google'
        ? {
            models: [
              { name: 'models/x', supportedGenerationMethods: ['generateContent'], ...item },
            ],
          }
        : { data: [{ id: 'x', ...item }] };
    return parseModelPage(style, list, url)?.models[0].thinking;
  };
  const yes = { supported: true };
  const no = { supported: false };

  it('reads the effort levels and thinking types of Anthropic', () => {
    const effort = { ...yes, low: yes, high: yes, max: yes, xhigh: no, ultra: yes };
    const thinking = (disabled: object) => ({ ...yes, types: { adaptive: yes, disabled } });
    expect(thinkingOf('anthropic', { capabilities: { effort, thinking: thinking(no) } })).toEqual({
      levels: ['low', 'high', 'max'],
      off: false,
    });
    // A token budget instead of levels.
    expect(
      thinkingOf('anthropic', { capabilities: { effort: no, thinking: thinking(yes) } }),
    ).toEqual({ off: true });
    expect(thinkingOf('anthropic', { capabilities: { effort: no, thinking: no } })).toEqual({
      levels: [],
      off: false,
    });
    expect(thinkingOf('anthropic', {})).toBeUndefined();
  });

  it('reads the reasoning field of OpenRouter', () => {
    const reasoning = (value: object) => thinkingOf('openai', { reasoning: value });
    expect(reasoning({ mandatory: true, supported_efforts: ['max', 'high', 'low'] })).toEqual({
      levels: ['low', 'high', 'max'],
      off: false,
    });
    expect(reasoning({ mandatory: false, supported_efforts: ['high', 'none'] })).toEqual({
      levels: ['high'],
      off: true,
    });
    expect(reasoning({ mandatory: false, supported_efforts: null })).toEqual({ off: true });
    expect(reasoning({ mandatory: false })).toEqual({ off: true, toggle: true });
    expect(reasoning({ mandatory: true })).toEqual({ levels: [], off: false });
    expect(thinkingOf('openai', { supported_parameters: ['tools'] })).toEqual({
      levels: [],
      off: false,
    });
    expect(thinkingOf('openai', {})).toBeUndefined();
  });

  it('reads that a Google model does not think', () => {
    expect(thinkingOf('google', { thinking: false })).toEqual({ levels: [], off: false });
    expect(thinkingOf('google', { thinking: true })).toBeUndefined();
  });
});

describe('the chosen level', () => {
  it('is sent with every call, per model, and nothing is sent by default', async () => {
    const { id, model } = await customService();
    fetchMock.mockImplementation(async () => answer('{"ok":true}'));
    await ask(await settingsOf(id));
    await setAIServiceThinking(id, model, 'high');
    await ask(await settingsOf(id));
    await ask({ ...(await settingsOf(id)), model: 'other', thinking: undefined });
    await setAIServiceThinking(id, 'other', 'low');
    expect((await settingsOf(id)).thinking?.level).toBe('high');
    await setAIServiceThinking(id, model, undefined);
    expect((await settingsOf(id)).thinking).toBeUndefined();
    expect((await currentService(id))?.thinking).toEqual({ other: { level: 'low' } });
    expect(sentEfforts()).toEqual([undefined, 'high', undefined]);
  });

  it('is left out of the one-word Verify prompt', async () => {
    const { id, model } = await customService();
    await setAIServiceThinking(id, model, 'max');
    fetchMock.mockImplementation(async () => answer('ok'));
    await requestAIText({ settings: await settingsOf(id), source: 'verifyService', prompt: 'p' });
    expect(sentEfforts()).toEqual([undefined]);
  });

  it('is copied with a duplicated service', async () => {
    const { id, model } = await customService();
    await setAIServiceThinking(id, model, 'low');
    const copy = await duplicateAIService(id);
    expect((await currentService(copy?.id ?? ''))?.thinking).toEqual({ [model]: { level: 'low' } });
  });

  it('gives way to the default when the provider refuses it, and is not sent again', async () => {
    registerThinkingRejections();
    // The page that made the call reports it to the background; both are this test.
    vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockImplementation(async (message: unknown) => {
      await fakeBrowser.runtime.onMessage.trigger(message, { id: fakeBrowser.runtime.id });
    });
    const { id, model } = await customService();
    await setAIServiceThinking(id, model, 'max');
    fetchMock.mockImplementation(async (_input, init) =>
      String(init?.body).includes('reasoning_effort')
        ? json({ error: { message: 'Unsupported value: max' } }, 400)
        : answer('{"ok":true}'),
    );
    expect((await ask(await settingsOf(id))).object).toEqual({ ok: true });
    expect(sentEfforts()).toEqual(['max', undefined]);
    await vi.waitFor(async () =>
      expect((await currentService(id))?.thinking).toEqual({
        [model]: { level: 'max', rejected: true },
      }),
    );
    await ask(await settingsOf(id));
    expect(sentEfforts()).toEqual(['max', undefined, undefined]);
    // Choosing a level again tries it again.
    await setAIServiceThinking(id, model, 'high');
    expect((await settingsOf(id)).thinking?.level).toBe('high');
  });

  it('is not blamed when the request fails without it too, or for another reason', async () => {
    const report = vi.spyOn(fakeBrowser.runtime, 'sendMessage');
    const { id, model } = await customService();
    await setAIServiceThinking(id, model, 'high');
    fetchMock.mockImplementation(async () => json({ error: { message: 'No such model' } }, 400));
    await expect(ask(await settingsOf(id))).rejects.toThrow('No such model');
    expect(sentEfforts()).toEqual(['high', undefined]);
    fetchMock.mockClear();
    fetchMock.mockImplementation(async () => json({ error: { message: 'Bad key' } }, 401));
    await expect(ask(await settingsOf(id))).rejects.toThrow('Bad key');
    expect(sentEfforts()).toEqual(['high']);
    expect(report).not.toHaveBeenCalled();
  });
});
