import type { BrowserContext, Page, Worker } from '@playwright/test';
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

/** The approval choices in Options, by what each stores (the default stores nothing). */
const APPROVAL_CHOICES = {
  'Ask first': undefined,
  'Auto-approve safe changes': 'auto',
  "Don't ask": 'bypass',
};

/** The approval choice in Options, a dropdown; `choose` picks another option and waits for its save. */
function approvalChoice(page: Page, worker: Worker) {
  const control = page.getByRole('combobox', { name: 'Approval for changes' });
  return {
    control,
    async choose(option: keyof typeof APPROVAL_CHOICES) {
      await control.click();
      await page.getByRole('option', { name: option, exact: true }).click();
      await expect(control).toContainText(option);
      await expect
        .poll(async () => (await readSettings(worker)).agentBridgeApproval)
        .toBe(APPROVAL_CHOICES[option]);
    },
  };
}

/** Turns on the bridge with an open Options page, and returns how to call it as an agent. */
async function openAgentOptions({
  context,
  extensionId,
  extensionWorker,
  page,
}: {
  context: BrowserContext;
  extensionId: string;
  extensionWorker: Worker;
  page: Page;
}) {
  await installFakeBridge(extensionWorker);
  await setSettings(extensionWorker, { language: 'en', agentBridgeEnabled: true });
  await expect.poll(async () => (await bridgeState(extensionWorker)).connects).toHaveLength(1);
  await page.goto(`chrome-extension://${extensionId}/options.html`);
  await page.getByRole('tab', { name: 'For developers', exact: true }).click();
  const posted = async (id: string) =>
    (await bridgeState(extensionWorker)).posted.find((message) => message.id === id);
  return {
    call: (id: string, tool: string, args: Record<string, unknown>) =>
      sendFromBridge(extensionWorker, {
        type: 'call',
        id,
        client: { name: 'E2E agent' },
        tool,
        args,
      }),
    result: (id: string) => expect.poll(() => posted(id)),
    planId: async (id: string) =>
      ((await posted(id))?.result as { planId: string } | undefined)?.planId ?? '',
    approvalPages: () => context.pages().filter((p) => p.url().includes('agent-approval')),
    nextApproval: () => context.waitForEvent('page', (p) => p.url().includes('agent-approval')),
  };
}

test('Options turns approval for changes off, and a local agent then saves without asking', async ({
  context,
  extensionId,
  extensionWorker,
  page,
}) => {
  const { folderId } = await seedFolder(extensionWorker, 'Agent Inbox', []);
  const agent = await openAgentOptions({ context, extensionId, extensionWorker, page });
  // Shown only while agents may change anything, and it asks first by default.
  const approval = approvalChoice(page, extensionWorker);
  await expect(page.getByRole('switch', { name: 'Allow changes' })).not.toBeChecked();
  await expect(approval.control).toHaveCount(0);
  await page.getByRole('switch', { name: 'Allow changes' }).click();
  await expect(approval.control).toContainText('Ask first');
  await approval.choose("Don't ask");
  const save = (id: string) =>
    agent.call(id, 'saveBookmark', {
      url: `https://agent.e2e.invalid/${id}`,
      title: `Page ${id}`,
      folder: `f:${folderId}`,
    });

  await save('3.1');
  await agent.result('3.1').toMatchObject({ isError: false, result: { created: true } });
  expect(await childTitles(extensionWorker, folderId)).toEqual(['Page 3.1']);
  expect(agent.approvalPages()).toHaveLength(0);

  // Back to asking: the next change waits in the approval window again.
  await approval.choose('Ask first');
  const opened = agent.nextApproval();
  await save('3.2');
  await answer(await opened, 'Decline');
  await agent
    .result('3.2')
    .toMatchObject({ isError: true, result: { error: { code: 'not_allowed' } } });
  expect(await childTitles(extensionWorker, folderId)).toEqual(['Page 3.1']);

  // An agent cannot turn asking off itself.
  await agent.call('3.3', 'changeSettings', { changes: { agentBridgeApproval: 'bypass' } });
  await agent
    .result('3.3')
    .toMatchObject({ isError: true, result: { error: { code: 'not_allowed' } } });
  expect(agent.approvalPages()).toHaveLength(0);
});

test('Options auto-approves safe changes, and changing one rule makes the rules custom', async ({
  context,
  extensionId,
  extensionWorker,
  page,
}) => {
  const { folderId, ids } = await seedFolder(extensionWorker, 'Agent Inbox', [
    { title: 'One', url: 'https://agent.e2e.invalid/one' },
    { title: 'Two', url: 'https://agent.e2e.invalid/two' },
  ]);
  const agent = await openAgentOptions({ context, extensionId, extensionWorker, page });
  await page.getByRole('switch', { name: 'Allow changes' }).click();
  const approval = approvalChoice(page, extensionWorker);
  await expect(page.getByText('Ask above this many items')).toHaveCount(0);
  await approval.choose('Auto-approve safe changes');

  const rename = (id: string, titles: string[]) =>
    agent.call(id, 'proposeChanges', {
      summary: 'Tidy up',
      changes: titles.map((title, index) => ({
        action: 'renameBookmark',
        input: { ref: `b:${[ids.One, ids.Two][index]}`, title },
      })),
    });
  const apply = async (id: string, proposal: string) => {
    await agent.result(proposal).toMatchObject({ isError: false });
    await agent.call(id, 'applyChanges', { planId: await agent.planId(proposal) });
  };

  // A rename runs, a deletion asks.
  await rename('4.1', ['First', 'Second']);
  await apply('4.2', '4.1');
  await agent.result('4.2').toMatchObject({ isError: false, result: { applied: 2 } });
  expect(agent.approvalPages()).toHaveLength(0);
  await agent.call('4.3', 'proposeChanges', {
    summary: 'Remove it',
    changes: [{ action: 'deleteBookmarks', input: { refs: [`b:${ids.One}`] } }],
  });
  let opened = agent.nextApproval();
  await apply('4.4', '4.3');
  await answer(await opened, 'Decline');
  await agent.result('4.4').toMatchObject({ isError: true });
  expect(await childTitles(extensionWorker, folderId)).toEqual(['First', 'Second']);

  // More items than the limit: the same kind of change asks.
  await page.getByRole('textbox', { name: 'Ask above this many items' }).fill('1');
  await page.keyboard.press('Tab');
  await expect.poll(async () => (await readSettings(extensionWorker)).agentBridgeAskAbove).toBe(1);
  await rename('4.5', ['A', 'B']);
  opened = agent.nextApproval();
  await apply('4.6', '4.5');
  await answer(await opened, 'Approve');
  await agent.result('4.6').toMatchObject({ isError: false, result: { applied: 2 } });

  // The rules show what the choice does; changing one switches it to Custom.
  const rules = page.getByTestId('agent-bridge-rules');
  await rules.getByRole('button', { name: 'Show rules' }).click();
  const renames = rules.getByRole('radiogroup', { name: 'Rename and change addresses' });
  const saves = rules.getByRole('radiogroup', { name: 'Save bookmarks and create folders' });
  await expect(renames.getByRole('radio', { name: 'Allow' })).toBeChecked();
  await renames.getByRole('radio', { name: 'Block' }).click();
  await expect(approval.control).toContainText('Custom');
  await expect(saves.getByRole('radio', { name: 'Allow' })).toBeChecked();
  await expect
    .poll(async () => (await readSettings(extensionWorker)).agentBridgeRules)
    .toMatchObject({ edit: 'block', save: 'allow' });
  await rename('4.7', ['C']);
  await agent.result('4.7').toMatchObject({
    isError: true,
    result: { error: { message: 'The user does not let local agents do this: edit.' } },
  });

  // A lookup can ask too, and nothing is sent before the answer.
  await rules
    .getByRole('radiogroup', { name: 'Look up and search bookmarks' })
    .getByRole('radio', { name: 'Ask' })
    .click();
  await expect
    .poll(async () => (await readSettings(extensionWorker)).agentBridgeRules)
    .toMatchObject({ lookUp: 'ask', edit: 'block', save: 'allow' });
  opened = agent.nextApproval();
  await agent.call('4.8', 'searchBookmarks', { query: 'agent inbox' });
  const lookup = await opened;
  await expect(lookup.getByTestId('agent-approval')).toContainText('Allow this lookup?');
  await expect(lookup.getByTestId('agent-approval')).toContainText('query: agent inbox');
  await answer(lookup, 'Decline');
  await agent.result('4.8').toMatchObject({ isError: true });

  // Choosing a preset goes back to its rules.
  await approval.choose('Ask first');
  await expect(renames.getByRole('radio', { name: 'Ask' })).toBeChecked();
});

test('a folder chosen in Options asks before each change in it, even with Don’t ask', async ({
  context,
  extensionId,
  extensionWorker,
  page,
}) => {
  const guarded = await seedFolder(extensionWorker, 'Taxes', []);
  const other = await seedFolder(extensionWorker, 'Agent Inbox', []);
  const agent = await openAgentOptions({ context, extensionId, extensionWorker, page });
  await page.getByRole('switch', { name: 'Allow changes' }).click();
  await approvalChoice(page, extensionWorker).choose("Don't ask");
  const addFolder = page.getByRole('combobox', { name: 'Folders that always ask' });
  // Letters typed on the closed list add nothing: only a folder picked from the open list is added.
  await addFolder.focus();
  await page.keyboard.type('o');
  await addFolder.press('Enter');
  await page.keyboard.type('Taxes');
  await expect(page.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Remove .*Taxes/ })).toBeVisible();
  await expect
    .poll(async () => (await readSettings(extensionWorker)).agentBridgeAskFolders)
    .toEqual([guarded.folderId]);

  const save = (id: string, folderId: string) =>
    agent.call(id, 'saveBookmark', {
      url: `https://agent.e2e.invalid/${id}`,
      title: `Page ${id}`,
      folder: `f:${folderId}`,
    });
  await save('5.1', other.folderId);
  await agent.result('5.1').toMatchObject({ isError: false });
  expect(agent.approvalPages()).toHaveLength(0);
  const opened = agent.nextApproval();
  await save('5.2', guarded.folderId);
  await answer(await opened, 'Decline');
  await agent.result('5.2').toMatchObject({ isError: true });
  expect(await childTitles(extensionWorker, guarded.folderId)).toEqual([]);

  // Taken off the list, the folder no longer asks.
  await page.getByRole('button', { name: /^Remove .*Taxes/ }).click();
  await expect
    .poll(async () => (await readSettings(extensionWorker)).agentBridgeAskFolders)
    .toBeUndefined();
  await save('5.3', guarded.folderId);
  await agent.result('5.3').toMatchObject({ isError: false });
});
