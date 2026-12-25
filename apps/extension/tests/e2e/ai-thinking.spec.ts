import type { BrowserContext, Page, Worker } from '@playwright/test';
import { streamChunks } from './ai-helpers';
import { MOCK_PROVIDER_CORS_HEADERS } from './ai-provider-mock';
import { expect, test, toastRegion } from './fixtures';
import { readStored, replaceSettings, STORAGE_ITEMS, seedAIServices } from './storage';

// Website access is pre-granted, so Refresh Models never waits on the permission prompt.
test.use({ grantWebHostAccess: true });

const BASE_URL = 'https://thinking.e2e.invalid/v1';

type SentRequest = { model?: string; reasoning_effort?: string };

/** An OpenAI-style model list as OpenRouter fills it, and a chat that refuses `refused`. */
async function stubProvider(context: BrowserContext, refused?: string) {
  const sent: SentRequest[] = [];
  let answers = 0;
  await context.route(`${BASE_URL}/**`, async (route) => {
    if (route.request().url().endsWith('/models')) {
      await route.fulfill({
        status: 200,
        headers: MOCK_PROVIDER_CORS_HEADERS,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'always-thinks',
              reasoning: { mandatory: true, supported_efforts: ['max', 'high', 'low'] },
            },
            { id: 'on-or-off', reasoning: { mandatory: false } },
            { id: 'plain', supported_parameters: ['tools'] },
          ],
        }),
      });
      return;
    }
    const request = JSON.parse(route.request().postData() ?? '{}') as SentRequest;
    sent.push(request);
    if (refused && request.reasoning_effort === refused) {
      await route.fulfill({
        status: 400,
        headers: MOCK_PROVIDER_CORS_HEADERS,
        contentType: 'application/json',
        body: JSON.stringify({ error: { message: `Unsupported value: '${refused}'` } }),
      });
      return;
    }
    answers += 1;
    await streamChunks(route, [{ role: 'assistant', content: `Answer ${answers}` }], 'stop');
  });
  return sent;
}

async function setUp(worker: Worker, model: string) {
  await replaceSettings(worker, { language: 'en', aiEnabled: true, aiAutoTriggerOnOpen: false });
  await seedAIServices(worker, [
    {
      id: 'proxy',
      name: 'Proxy',
      provider: 'custom',
      model,
      credentials: { apiKey: 'synthetic-key', baseUrl: BASE_URL },
    },
  ]);
}

async function openEditor(page: Page, extensionId: string) {
  await page.goto(`chrome-extension://${extensionId}/options.html?category=ai&service=proxy`);
  const editor = page.getByTestId('ai-service-editor');
  return { editor, thinking: editor.getByRole('combobox', { name: 'Thinking Effort' }) };
}

/** Asks in the popup and waits for the stub's answer number `answer`; the last chat reopens. */
async function askAI(page: Page, extensionId: string, answer: number) {
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await page.getByRole('button', { name: 'Ask AI about your bookmarks or this page' }).click();
  const chat = page.getByTestId('ask-ai');
  const box = chat.getByRole('textbox', { name: /Ask about your bookmarks/ });
  await box.fill('Hello');
  await box.press('Enter');
  await expect(chat.getByText(`Answer ${answer}`)).toBeVisible();
}

test('Thinking Effort offers the levels each model reports and remembers one per model', async ({
  context,
  extensionId,
  extensionWorker,
  page,
}) => {
  await setUp(extensionWorker, 'always-thinks');
  await stubProvider(context);
  const { editor, thinking } = await openEditor(page, extensionId);
  const levels = page.getByRole('option');

  // Before the list is read, every level: this address may serve any model. Never Off.
  await expect(thinking).toHaveText('Provider default');
  await thinking.click();
  await expect(levels).toHaveText([
    'Provider default',
    'Minimal',
    'Low',
    'Medium',
    'High',
    'Extra high',
    'Maximum',
  ]);
  await page.keyboard.press('Escape');

  await editor.getByRole('button', { name: 'Refresh Models' }).click();
  await expect(editor.getByTestId('ai-service-status')).toContainText('3');
  await thinking.click();
  await expect(levels).toHaveText(['Provider default', 'Low', 'High', 'Maximum']);
  await page.getByRole('option', { name: 'High', exact: true }).click();
  await expect(thinking).toHaveText('High');

  const chooseModel = async (model: string) => {
    await editor.getByRole('combobox', { name: 'AI Model' }).click();
    await page.getByRole('option', { name: model }).click();
  };
  await chooseModel('on-or-off');
  await expect(thinking).toHaveText('Provider default');
  await thinking.click();
  await expect(levels).toHaveText(['Provider default', 'Off', 'On']);
  await page.getByRole('option', { name: 'Off' }).click();

  await chooseModel('plain');
  await expect(thinking).toBeDisabled();
  await expect(editor).toContainText('This model has no thinking levels to choose from.');

  await chooseModel('always-thinks');
  await expect(thinking).toHaveText('High');
  await page.reload();
  await expect(thinking).toHaveText('High');
  await thinking.click();
  await page.getByRole('option', { name: 'Provider default' }).click();
  await expect
    .poll(async () => {
      type Stored = { services: { thinking?: unknown }[] };
      return (await readStored<Stored>(extensionWorker, STORAGE_ITEMS.aiServices))?.services[0]
        .thinking;
    })
    .toEqual({ 'on-or-off': { level: 'none' } });
});

test('[mocked provider contract] Ask AI sends the chosen level, and nothing by default', async ({
  context,
  extensionId,
  extensionWorker,
  page,
}) => {
  await setUp(extensionWorker, 'any-model');
  const sent = await stubProvider(context);
  await askAI(page, extensionId, 1);
  expect(sent.map((request) => request.reasoning_effort)).toEqual([undefined]);

  const { thinking } = await openEditor(page, extensionId);
  await thinking.click();
  await page.getByRole('option', { name: 'Low' }).click();
  await expect(thinking).toHaveText('Low');
  await askAI(page, extensionId, 2);
  expect(sent.at(-1)?.reasoning_effort).toBe('low');
});

test('[mocked provider contract] a refused level still gets an answer, says so, and is not sent again', async ({
  context,
  extensionId,
  extensionWorker,
  page,
}) => {
  await setUp(extensionWorker, 'any-model');
  const sent = await stubProvider(context, 'max');
  const { thinking } = await openEditor(page, extensionId);
  await thinking.click();
  await page.getByRole('option', { name: 'Maximum' }).click();
  await expect(thinking).toHaveText('Maximum');

  await askAI(page, extensionId, 1);
  await expect(toastRegion(page)).toContainText('Thinking effort not accepted');
  await expect(toastRegion(page)).toContainText('Proxy refused the thinking effort');
  expect(sent.map((request) => request.reasoning_effort)).toEqual(['max', undefined]);

  await askAI(page, extensionId, 2);
  expect(sent.map((request) => request.reasoning_effort)).toEqual(['max', undefined, undefined]);

  const editor = await openEditor(page, extensionId);
  await expect(editor.editor).toContainText('The provider refused Maximum for this model');
  await editor.thinking.click();
  await page.getByRole('option', { name: 'High', exact: true }).click();
  await expect(editor.editor).not.toContainText('The provider refused');
});
