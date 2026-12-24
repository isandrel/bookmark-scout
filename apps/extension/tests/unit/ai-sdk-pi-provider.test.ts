import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { type AssistantMessageEvent, createModels, normalizeContext } from '@earendil-works/pi-ai';
import {
  createRegistry,
  defineExtension,
  defineTool,
  Harness,
  MemoryStorage,
} from '@earendil-works/pi-durable';
import { tool } from 'ai';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createAISdkPiProvider, toAISdkRequest } from '@/services/ai-sdk-pi-provider.lazy';
import { finishPart, scriptedStreamModel, textParts } from './scripted-stream-model';

const piModel = { id: 'm', contextWindow: 32_000, maxTokens: 1_000 };

/** The JSON Schema of a tool taking one number, as pi-ai takes tool parameters. */
const numberSchema = (name: string) => ({
  type: 'object',
  properties: { [name]: { type: 'number' } },
  required: [name],
});

async function collect(answers: unknown[][], context = 'Hello') {
  const { model, calls } = scriptedStreamModel(answers);
  const provider = createAISdkPiProvider({
    id: 'service',
    models: [piModel],
    languageModel: () => model,
  });
  const [chat] = provider.getModels();
  const events: AssistantMessageEvent[] = [];
  const stream = provider.streamSimple(
    chat,
    normalizeContext({ messages: [{ role: 'user', content: context, timestamp: 1 }] }),
  );
  for await (const event of stream) events.push(event);
  return { events, result: await stream.result(), calls };
}

describe('AI SDK models as a pi-ai provider', () => {
  it('streams text as pi-ai events, with the usage', async () => {
    const { events, result } = await collect([[...textParts('Hi there'), finishPart('stop')]]);
    expect(events.map((event) => event.type)).toEqual([
      'start',
      'text_start',
      'text_delta',
      'text_delta',
      'text_end',
      'done',
    ]);
    expect(result).toMatchObject({
      stopReason: 'stop',
      content: [{ type: 'text', text: 'Hi there' }],
      usage: { input: 12, output: 5, cacheRead: 2, reasoning: 2 },
    });
  });

  it('hands tool calls back without running them, and a cut-off answer as length', async () => {
    const { result } = await collect([
      [
        { type: 'tool-call', toolCallId: 'c1', toolName: 'listFolders', input: '{"depth":2}' },
        finishPart('tool-calls'),
      ],
    ]);
    expect(result.stopReason).toBe('toolUse');
    expect(result.content).toEqual([
      { type: 'toolCall', id: 'c1', name: 'listFolders', arguments: { depth: 2 } },
    ]);
    const cut = await collect([[...textParts('Half'), finishPart('length')]]);
    expect(cut.result.stopReason).toBe('length');
  });

  it('reports a failed request as an error answer', async () => {
    const { model } = scriptedStreamModel([]);
    const provider = createAISdkPiProvider({
      id: 'service',
      models: [piModel],
      languageModel: () => model,
    });
    const result = await provider
      .streamSimple(
        provider.getModels()[0],
        normalizeContext({ messages: [{ role: 'user', content: 'Hi', timestamp: 1 }] }),
      )
      .result();
    expect(result).toMatchObject({ stopReason: 'error', errorMessage: 'no answer 1' });
  });

  it('offers provider-run tools on every call and keeps their calls out of the transcript', async () => {
    const { model, calls } = scriptedStreamModel([
      [
        {
          type: 'tool-call',
          toolCallId: 'w1',
          toolName: 'webSearch',
          input: '{}',
          providerExecuted: true,
        },
        ...textParts('Found it'),
        finishPart('stop'),
      ],
    ]);
    const provider = createAISdkPiProvider({
      id: 'service',
      models: [piModel],
      languageModel: () => model,
      providerTools: () => ({
        webSearch: tool({ inputSchema: z.object({}), execute: async () => 'results' }),
      }),
    });
    const result = await provider
      .streamSimple(
        provider.getModels()[0],
        normalizeContext({ messages: [{ role: 'user', content: 'Search', timestamp: 1 }] }),
      )
      .result();
    expect(calls[0].tools?.map((offered) => offered.name)).toContain('webSearch');
    expect(result.content).toEqual([{ type: 'text', text: 'Found it' }]);
  });

  it('turns a transcript into one system prompt, messages, and the current tools', () => {
    const request = toAISdkRequest(
      normalizeContext({
        systemPrompt: 'Be brief.',
        tools: [
          {
            name: 'listFolders',
            description: 'List folders',
            parameters: numberSchema('depth'),
          },
        ],
        messages: [
          { role: 'user', content: 'Folders?', timestamp: 1 },
          {
            role: 'assistant',
            content: [
              { type: 'thinking', thinking: 'List them.' },
              { type: 'toolCall', id: 'c1', name: 'listFolders', arguments: { depth: 1 } },
            ],
            api: 'ai-sdk',
            provider: 'service',
            model: 'm',
            usage: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 0,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            stopReason: 'toolUse',
            timestamp: 2,
          },
          {
            role: 'toolResult',
            toolCallId: 'c1',
            toolName: 'listFolders',
            content: [{ type: 'text', text: 'No such folder' }],
            isError: true,
            timestamp: 3,
          },
        ],
      }),
    );
    expect(request.system).toBe('Be brief.');
    expect(Object.keys(request.tools)).toEqual(['listFolders']);
    expect(request.messages).toEqual([
      { role: 'user', content: 'Folders?' },
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'List them.' },
          { type: 'tool-call', toolCallId: 'c1', toolName: 'listFolders', input: { depth: 1 } },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'c1',
            toolName: 'listFolders',
            output: { type: 'error-text', value: 'No such folder' },
          },
        ],
      },
    ]);
  });

  it('sends signed thinking back whole within the turn, and unsigned after it', async () => {
    const signed = { anthropic: { signature: 'sig' } };
    const { result } = await collect([
      [
        { type: 'reasoning-start', id: 'r' },
        { type: 'reasoning-delta', id: 'r', delta: 'List them.' },
        { type: 'reasoning-delta', id: 'r', delta: '', providerMetadata: signed },
        { type: 'reasoning-end', id: 'r' },
        {
          type: 'reasoning-start',
          id: 'h',
          providerMetadata: { anthropic: { redactedData: 'hidden' } },
        },
        { type: 'reasoning-end', id: 'h' },
        finishPart('tool-calls'),
      ],
    ]);
    const question = (timestamp: number) => ({ role: 'user' as const, content: 'Hi', timestamp });
    const turn = toAISdkRequest(normalizeContext({ messages: [question(1), result] }));
    expect(turn.messages[1].content).toEqual([
      { type: 'reasoning', text: 'List them.', providerOptions: signed },
      {
        type: 'reasoning',
        text: '',
        providerOptions: { anthropic: { redactedData: 'hidden' } },
      },
    ]);
    const next = toAISdkRequest(normalizeContext({ messages: [question(1), result, question(2)] }));
    expect(next.messages[1].content).toEqual([{ type: 'reasoning', text: 'List them.' }]);
  });

  it('runs a Pi Durable tool loop end to end', async () => {
    const { model, calls } = scriptedStreamModel([
      [
        { type: 'tool-call', toolCallId: 'c1', toolName: 'count', input: '{"n":3}' },
        finishPart('tool-calls'),
      ],
      [...textParts('Counted to 3'), finishPart('stop')],
    ]);
    const models = createModels();
    models.setProvider(
      createAISdkPiProvider({ id: 'service', models: [piModel], languageModel: () => model }),
    );
    const count = defineTool({
      name: 'count',
      description: 'Count to n',
      parameters: numberSchema('n'),
      execute: async (args) => ({
        output: [{ type: 'text', text: `1..${(args as { n: number }).n}` }],
      }),
    });
    const registry = createRegistry();
    registry.install(defineExtension({ name: 'counting', tools: [count] }));
    const context = BACKGROUND_CONTEXT;
    const harness = await Harness.open(new MemoryStorage(), { models, registry }, context);
    try {
      const root = await harness.root(context, {
        agent: { model: { provider: 'service', modelId: 'm' } },
      });
      const submission = await root.submit({ type: 'input', content: 'Count to 3' }, context);
      const settled = await submission.wait(context);
      expect(settled).toMatchObject({ status: 'done' });
      // The second call saw the tool's result, which Pi Durable ran.
      expect(JSON.stringify(calls[1].prompt)).toContain('1..3');
    } finally {
      await harness.close(context);
    }
  });
});
