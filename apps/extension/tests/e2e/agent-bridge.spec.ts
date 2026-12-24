import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures';
import { childTitles, seedFolder } from './popup-helpers';
import { readSettings, setSettings } from './storage';

/**
 * Access for local AI agents. The bridge program is not installed in the test browser, so the
 * worker's `runtime.connectNative` is replaced by a port the test plays the program on: it records
 * what the extension posts and delivers what the test sends.
 */

test.use({ grantPermissions: ['nativeMessaging'] });

type FakeBridge = { posted: Record<string, unknown>[]; connects: string[]; disconnects: number };

async function installFakeBridge(worker: Worker) {
  await worker.evaluate(() => {
    type Listener = (message: unknown) => void;
    const state = {
      posted: [] as unknown[],
      connects: [] as string[],
      disconnects: 0,
      deliver: undefined as Listener | undefined,
    };
    Object.assign(globalThis, { __fakeBridge: state });
    Object.defineProperty(chrome.runtime, 'connectNative', {
      configurable: true,
      value: (name: string) => {
        state.connects.push(name);
        const messageListeners: Listener[] = [];
        state.deliver = (message) => {
          for (const listener of messageListeners) listener(message);
        };
        return {
          name,
          postMessage: (message: unknown) => state.posted.push(JSON.parse(JSON.stringify(message))),
          disconnect: () => {
            state.disconnects += 1;
          },
          onMessage: { addListener: (listener: Listener) => messageListeners.push(listener) },
          onDisconnect: { addListener: () => undefined },
        };
      },
    });
  });
}

function bridgeState(worker: Worker): Promise<FakeBridge> {
  return worker.evaluate(() => {
    const { posted, connects, disconnects } = (
      globalThis as unknown as { __fakeBridge: FakeBridge }
    ).__fakeBridge;
    return { posted, connects, disconnects };
  });
}

function sendFromBridge(worker: Worker, message: unknown) {
  return worker.evaluate((sent) => {
    (
      globalThis as unknown as { __fakeBridge: { deliver?: (message: unknown) => void } }
    ).__fakeBridge.deliver?.(sent);
  }, message);
}

test('Options turns on access for local AI agents, which look up bookmarks through the bridge', async ({
  extensionBrowser,
  extensionId,
  extensionWorker,
  page,
}) => {
  await seedFolder(extensionWorker, 'Agent Docs', [
    { title: 'Bridge handbook', url: 'https://example.com/handbook?token=secret123' },
  ]);
  await installFakeBridge(extensionWorker);
  await setSettings(extensionWorker, { language: 'en' });

  await page.goto(`chrome-extension://${extensionId}/options.html`);
  // Local agents are for developers, apart from the AI tab.
  await page.getByRole('tab', { name: 'AI', exact: true }).click();
  await expect(page.getByRole('switch', { name: 'Allow local AI agents' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'For developers', exact: true }).click();
  const toggle = page.getByRole('switch', { name: 'Allow local AI agents' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect
    .poll(async () => (await readSettings(extensionWorker)).agentBridgeEnabled)
    .toBe(true);

  // The extension starts the bridge program and tells it which actions agents may use.
  await expect
    .poll(async () => (await bridgeState(extensionWorker)).connects)
    .toEqual(['com.bookmark_scout.bridge']);
  // The hello is posted just after the port connects; on a slower runner (Edge CI) it may not be
  // there yet when the connection is first seen.
  await expect
    .poll(async () => (await bridgeState(extensionWorker)).posted.length)
    .toBeGreaterThan(0);
  const [hello] = (await bridgeState(extensionWorker)).posted;
  // The build's browser: the Edge build reports itself as edge.
  const extensionBrowserId = extensionBrowser === 'msedge' ? 'edge' : 'chrome';
  expect(hello).toMatchObject({ type: 'hello', protocol: 1, browser: extensionBrowserId });
  const tools = ((hello?.tools ?? []) as { name: string }[]).map((tool) => tool.name);
  expect(tools).toContain('searchBookmarks');
  expect(tools).not.toContain('applyChanges');

  const status = page.getByTestId('agent-bridge-status').getByRole('status');
  await expect(status).toHaveText(/Starting the bridge program/);
  await sendFromBridge(extensionWorker, { type: 'ready' });
  await expect(status).toHaveText(/Ready\. AI agents on this computer/);

  // A call is answered from the bookmarks, with private values hidden.
  await sendFromBridge(extensionWorker, {
    type: 'call',
    id: '1.1',
    client: { name: 'E2E agent' },
    tool: 'searchBookmarks',
    args: { query: 'bridge handbook' },
  });
  await expect
    .poll(async () => (await bridgeState(extensionWorker)).posted.find((m) => m.id === '1.1'))
    .toMatchObject({
      type: 'result',
      isError: false,
      result: {
        results: [
          expect.objectContaining({
            title: 'Bridge handbook',
            url: 'https://example.com/handbook?token=REDACTED',
          }),
        ],
      },
    });

  // Turning an action off sends a new tool list without it, and a call for it is refused.
  await page
    .getByTestId('agent-bridge-actions')
    .getByRole('checkbox', { name: 'Search bookmarks' })
    .click();
  await expect
    .poll(async () => {
      const latest = (await bridgeState(extensionWorker)).posted.filter((m) => m.type === 'hello');
      return ((latest.at(-1)?.tools ?? []) as { name: string }[]).map((tool) => tool.name);
    })
    .not.toContain('searchBookmarks');
  await sendFromBridge(extensionWorker, {
    type: 'call',
    id: '1.2',
    client: { name: 'E2E agent' },
    tool: 'searchBookmarks',
    args: { query: 'bridge' },
  });
  await expect
    .poll(async () => (await bridgeState(extensionWorker)).posted.find((m) => m.id === '1.2'))
    .toMatchObject({ isError: true, result: { error: { code: 'not_allowed' } } });

  // Turning access off closes the connection.
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect.poll(async () => (await bridgeState(extensionWorker)).disconnects).toBe(1);
});

/**
 * Clicks an answer in the approval window. The window may close itself before the click returns;
 * the result the agent gets is the check.
 */
async function answer(approvals: Page, name: 'Approve' | 'Decline') {
  await approvals
    .getByTestId('agent-approval')
    .getByRole('button', { name })
    .click()
    .catch((error: unknown) => {
      if (!approvals.isClosed()) throw error;
    });
}

test('a local agent saves a page only after the user approves it in the approval window', async ({
  context,
  extensionWorker,
}) => {
  const { folderId } = await seedFolder(extensionWorker, 'Agent Inbox', []);
  await installFakeBridge(extensionWorker);
  await setSettings(extensionWorker, {
    language: 'en',
    agentBridgeEnabled: true,
    agentBridgeWrites: true,
  });
  await expect.poll(async () => (await bridgeState(extensionWorker)).connects).toHaveLength(1);
  await expect
    .poll(async () => {
      const [hello] = (await bridgeState(extensionWorker)).posted;
      return ((hello?.tools ?? []) as { name: string }[]).map((tool) => tool.name);
    })
    .toContain('saveBookmark');

  const save = (id: string, title: string) =>
    sendFromBridge(extensionWorker, {
      type: 'call',
      id,
      client: { name: 'E2E agent' },
      tool: 'saveBookmark',
      args: { url: `https://agent.e2e.invalid/${id}`, title, folder: `f:${folderId}` },
    });
  const result = (id: string) =>
    expect.poll(async () => (await bridgeState(extensionWorker)).posted.find((m) => m.id === id));

  // The request opens the approval window, which names the agent and the change.
  const opened = context.waitForEvent('page', (page) => page.url().includes('agent-approval'));
  await save('2.1', 'Approved page');
  const approvals = await opened;
  const request = approvals.getByTestId('agent-approval');
  await expect(request).toContainText('From “E2E agent” (the name the agent gave)');
  // The agent named the folder by reference; the user reads its path.
  await expect(request).toContainText(/Save “Approved page” to .*Agent Inbox/);
  await expect(request).not.toContainText(`f:${folderId}`);
  // Nothing is saved before the answer.
  expect(await childTitles(extensionWorker, folderId)).toEqual([]);
  await answer(approvals, 'Approve');
  await result('2.1').toMatchObject({ type: 'result', isError: false, result: { created: true } });
  expect(await childTitles(extensionWorker, folderId)).toEqual(['Approved page']);

  // Declined: the agent is told, and nothing changes.
  const reopened = context.waitForEvent('page', (page) => page.url().includes('agent-approval'));
  await save('2.2', 'Declined page');
  await answer(await reopened, 'Decline');
  await result('2.2').toMatchObject({
    isError: true,
    result: { error: { code: 'not_allowed', message: 'The user declined this change.' } },
  });
  expect(await childTitles(extensionWorker, folderId)).toEqual(['Approved page']);
});

test('Options turns approval for changes off, and a local agent then saves without asking', async ({
  context,
  extensionId,
  extensionWorker,
  page,
}) => {
  const { folderId } = await seedFolder(extensionWorker, 'Agent Inbox', []);
  await installFakeBridge(extensionWorker);
  await setSettings(extensionWorker, { language: 'en', agentBridgeEnabled: true });
  await expect.poll(async () => (await bridgeState(extensionWorker)).connects).toHaveLength(1);

  await page.goto(`chrome-extension://${extensionId}/options.html`);
  await page.getByRole('tab', { name: 'For developers', exact: true }).click();
  // Shown only while agents may change anything, and it asks first by default.
  const approval = page.getByRole('radiogroup', { name: 'Approval for changes' });
  await expect(page.getByRole('switch', { name: 'Allow changes' })).not.toBeChecked();
  await expect(approval).toHaveCount(0);
  await page.getByRole('switch', { name: 'Allow changes' }).click();
  await expect(approval.getByRole('radio', { name: 'Ask first' })).toBeChecked();
  await approval.getByRole('radio', { name: "Don't ask" }).click();
  await expect
    .poll(async () => (await readSettings(extensionWorker)).agentBridgeApproval)
    .toBe('bypass');

  const call = (id: string, tool: string, args: Record<string, unknown>) =>
    sendFromBridge(extensionWorker, {
      type: 'call',
      id,
      client: { name: 'E2E agent' },
      tool,
      args,
    });
  const result = (id: string) =>
    expect.poll(async () => (await bridgeState(extensionWorker)).posted.find((m) => m.id === id));
  const save = (id: string) =>
    call(id, 'saveBookmark', {
      url: `https://agent.e2e.invalid/${id}`,
      title: `Page ${id}`,
      folder: `f:${folderId}`,
    });
  const approvalPages = () => context.pages().filter((p) => p.url().includes('agent-approval'));

  await save('3.1');
  await result('3.1').toMatchObject({ isError: false, result: { created: true } });
  expect(await childTitles(extensionWorker, folderId)).toEqual(['Page 3.1']);
  expect(approvalPages()).toHaveLength(0);

  // Back to asking: the next change waits in the approval window again.
  await approval.getByRole('radio', { name: 'Ask first' }).click();
  await expect
    .poll(async () => (await readSettings(extensionWorker)).agentBridgeApproval)
    .toBeUndefined();
  const opened = context.waitForEvent('page', (p) => p.url().includes('agent-approval'));
  await save('3.2');
  await answer(await opened, 'Decline');
  await result('3.2').toMatchObject({ isError: true, result: { error: { code: 'not_allowed' } } });
  expect(await childTitles(extensionWorker, folderId)).toEqual(['Page 3.1']);

  // An agent cannot turn asking off itself.
  await call('3.3', 'changeSettings', { changes: { agentBridgeApproval: 'bypass' } });
  await result('3.3').toMatchObject({ isError: true, result: { error: { code: 'not_allowed' } } });
  expect(approvalPages()).toHaveLength(0);
});
