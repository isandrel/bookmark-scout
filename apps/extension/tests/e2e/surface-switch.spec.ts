/**
 * Switching between the popup and the side panel with the button beside the search box, and what
 * the toolbar icon opens (Options > Behavior > Toolbar icon). Playwright cannot click the toolbar
 * icon or reach a real popup or panel, so the pages start in a tab and the tests read the
 * browser's own list of open surfaces.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures';
import { openOptionsTab } from './options-helpers';
import { openPopup } from './popup-helpers';
import { readSettings, setSettings } from './storage';

const SWITCH_TO_PANEL = 'Open in side panel';
const SWITCH_TO_POPUP = 'Open as popup';

const openSurfaces = (worker: Worker) =>
  worker.evaluate(async () => {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['POPUP', 'SIDE_PANEL'] as chrome.runtime.ContextType[],
    });
    return contexts.map((context) => context.contextType as string);
  });

const iconOpensPanel = (worker: Worker) =>
  worker.evaluate(
    async () => (await chrome.sidePanel.getPanelBehavior()).openPanelOnActionClick ?? false,
  );

/** Switches from `page`, which may close itself before Playwright sees the click end. */
async function switchFrom(page: Page, name: string): Promise<void> {
  const closed = page.waitForEvent('close');
  await page
    .getByRole('button', { name })
    .click()
    .catch((error: unknown) => {
      if (!page.isClosed()) throw error;
    });
  await closed;
}

test('the switch button opens the other surface and closes its own, once or from now on', async ({
  context,
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, { language: 'en' });
  // Hidden until Options turns it on. This page then stays open when a switched one closes.
  await openPopup(page, extensionId);
  await expect(page.getByRole('button', { name: 'Open bookmark manager' })).toBeVisible();
  await expect(page.getByRole('button', { name: SWITCH_TO_PANEL })).toHaveCount(0);
  await openOptionsTab(page, extensionId, 'Appearance');
  await page
    .getByTestId('popup-layout-popupToolbarButtons')
    .getByRole('checkbox', { name: 'Popup and side panel switch' })
    .click();
  await expect
    .poll(async () => (await readSettings(extensionWorker)).popupToolbarButtons)
    .toContain('switchSurface');

  const popup = await context.newPage();
  await openPopup(popup, extensionId);
  await switchFrom(popup, SWITCH_TO_PANEL);
  await expect.poll(() => openSurfaces(extensionWorker)).toEqual(['SIDE_PANEL']);
  // Remember the Switch is off: the icon opens what it did.
  expect((await readSettings(extensionWorker)).toolbarClick).toBeUndefined();
  expect(await iconOpensPanel(extensionWorker)).toBe(false);

  await setSettings(extensionWorker, { toolbarClickFollowsSwitch: true });
  const again = await context.newPage();
  await openPopup(again, extensionId);
  await switchFrom(again, SWITCH_TO_PANEL);
  await expect
    .poll(async () => (await readSettings(extensionWorker)).toolbarClick)
    .toBe('side_panel');
  await expect.poll(() => iconOpensPanel(extensionWorker)).toBe(true);

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await switchFrom(panel, SWITCH_TO_POPUP);
  await expect.poll(() => openSurfaces(extensionWorker)).toContain('POPUP');
  await expect.poll(() => iconOpensPanel(extensionWorker)).toBe(false);
});

test('Toolbar Icon Opens in Options makes the icon open the side panel, keeping the popup available', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, { language: 'en' });
  expect(await iconOpensPanel(extensionWorker)).toBe(false);

  await openOptionsTab(page, extensionId, 'Behavior');
  const choices = page.getByRole('radiogroup', { name: 'Toolbar Icon Opens' });
  await choices.getByRole('radio', { name: 'Side panel' }).click();
  await expect.poll(() => iconOpensPanel(extensionWorker)).toBe(true);

  // Quick save still opens the popup where a page cannot show its result.
  await extensionWorker.evaluate(() => chrome.action.openPopup());
  await expect.poll(() => openSurfaces(extensionWorker)).toEqual(['POPUP']);

  await page.bringToFront();
  await choices.getByRole('radio', { name: 'Popup' }).click();
  await expect.poll(() => iconOpensPanel(extensionWorker)).toBe(false);
});
