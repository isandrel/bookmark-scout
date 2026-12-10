/**
 * What a first-time user sees: the page the popup saves, the AI-off notice over greyed-out AI
 * settings, and the Options button that leads to the bookmark export.
 */
import { expect, test } from './fixtures';
import { openPopup, seedFolder } from './popup-helpers';
import { bookmarksWithUrl } from './quick-save-helpers';
import { setSettings } from './storage';

test('the popup names the page it saves', async ({ extensionId, page }) => {
  // Pages open as tabs here, so the "current page" would be the popup itself.
  await page.addInitScript(() => {
    chrome.tabs.query = (async () => [
      {
        id: 99,
        index: 0,
        windowId: 1,
        active: true,
        title: 'E2E Banana bread recipe',
        url: 'https://e2e.invalid/banana-bread',
      },
    ]) as unknown as typeof chrome.tabs.query;
  });
  await openPopup(page, extensionId);
  await expect(page.getByTestId('current-page-line')).toContainText('Page to save:');
  await expect(page.getByTestId('current-page-title-input')).toHaveValue(
    'E2E Banana bread recipe',
  );
});

test('a saved page uses its bookmark name in the top line', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await page.addInitScript(() => {
    chrome.tabs.query = (async () => [
      {
        id: 99,
        index: 0,
        windowId: 1,
        active: true,
        title: 'E2E Banana bread recipe',
        url: 'https://e2e.invalid/banana-bread',
      },
    ]) as unknown as typeof chrome.tabs.query;
  });
  const { ids } = await seedFolder(extensionWorker, 'E2E Saved Page', [
    { title: 'Name given when saved', url: 'https://e2e.invalid/banana-bread' },
  ]);
  await openPopup(page, extensionId);

  await expect(page.getByTestId('current-page-saved-in')).toContainText('E2E Saved Page');
  const titleInput = page.getByTestId('current-page-title-input');
  await expect(titleInput).toHaveValue('Name given when saved');

  const url = 'https://e2e.invalid/banana-bread';
  const before = await bookmarksWithUrl(extensionWorker, url);
  await titleInput.click();
  await page.getByRole('combobox', { name: 'Search bookmarks, or type a folder name' }).click();
  await expect.poll(() => bookmarksWithUrl(extensionWorker, url)).toEqual(before);
  await expect(titleInput).toHaveValue('Name given when saved');

  await page.getByTestId('current-page-locate-bookmark').click();
  const bookmarkId = ids['Name given when saved'];
  const bookmarkLink = page.locator(`[data-tree-row-id="${bookmarkId}"]`);
  await expect(bookmarkLink).toBeFocused();
  await expect(page.getByTestId('current-page-folder-path')).toContainText('E2E Saved Page');
});

test('the locate button centers the saved page row in the tree', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  const url = 'https://e2e.invalid/centered';
  const title = 'Needle bookmark';
  const items = Array.from({ length: 60 }, (_, index) => ({
    title: `Filler ${String(index).padStart(2, '0')}`,
    url: `https://e2e.invalid/filler-${index}`,
  }));
  items.splice(30, 0, { title, url });
  await page.addInitScript((pageUrl) => {
    chrome.tabs.query = (async () => [
      {
        id: 99,
        index: 0,
        windowId: 1,
        active: true,
        title: 'Centered page',
        url: pageUrl,
      },
    ]) as unknown as typeof chrome.tabs.query;
  }, url);
  const { ids } = await seedFolder(extensionWorker, 'E2E Centered Page', items);
  await openPopup(page, extensionId);

  await page.getByTestId('current-page-locate-bookmark').click();
  const bookmarkId = ids[title];
  await expect(page.locator(`[data-tree-row-id="${bookmarkId}"]`)).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate((id) => {
        const row = [...document.querySelectorAll('[data-tree-row-id]')].find(
          (node) => node.getAttribute('data-tree-row-id') === id,
        );
        const scroll = document.querySelector('[data-slot="popup-tree-scroll"]');
        if (!row || !scroll) return Number.POSITIVE_INFINITY;
        const rowRect = row.getBoundingClientRect();
        const scrollRect = scroll.getBoundingClientRect();
        return Math.abs(
          (rowRect.top + rowRect.bottom) / 2 - (scrollRect.top + scrollRect.bottom) / 2,
        );
      }, bookmarkId),
    )
    .toBeLessThan(24);
});

test('with AI off, AI settings are greyed out under one notice and keep their values', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, { language: 'en', autoTaggingEnabled: true });
  await page.goto(`chrome-extension://${extensionId}/options.html?category=aiTools`);

  const notice = page.getByTestId('settings-requirement-notice');
  await expect(notice).toHaveCount(1);
  await expect(notice).toHaveText('AI is off — nothing here runs until you turn on AI Features.');
  const autoTagging = page.locator('[data-settings-section="autoTagging"]');
  await expect(autoTagging).toHaveAttribute('data-requirement-off', 'aiEnabled');
  // Still on, and still editable, so it can be set up before AI is turned on.
  await expect(autoTagging.getByRole('switch').first()).toBeChecked();
  await expect(autoTagging.getByRole('switch').first()).toBeEnabled();
  // The context packer works without AI, so it lives in Import & Export, not here.
  await expect(page.locator('[data-settings-section="contextPacker"]')).toHaveCount(0);

  await setSettings(extensionWorker, { aiEnabled: true });
  await expect(notice).toHaveCount(0);
  await expect(autoTagging).not.toHaveAttribute('data-requirement-off');

  // With AI off again, Import & Export shows the context packer, not greyed out.
  await setSettings(extensionWorker, { aiEnabled: false });
  await page.goto(`chrome-extension://${extensionId}/options.html?category=data`);
  const packer = page.locator('[data-settings-section="contextPacker"]');
  await expect(packer).toBeVisible();
  await expect(packer).not.toHaveAttribute('data-requirement-off');
});

test('Export Bookmarks in Options opens the manager on the export card', async ({
  context,
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, { language: 'en' });
  await page.goto(`chrome-extension://${extensionId}/options.html`);
  // The footer's backup buttons say what they hold: settings, not bookmarks.
  await expect(page.getByRole('button', { name: 'Back up settings' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Restore settings' })).toBeVisible();

  const [manager] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('button', { name: 'Export Bookmarks' }).click(),
  ]);
  // The manager may add the folder it shows (`?id=<bookmarks bar>`) once it loads.
  await expect(manager).toHaveURL(
    new RegExp(
      `^chrome-extension://${extensionId}/bookmarks\\.html(\\?id=[^#]*)?#export-bookmarks$`,
    ),
  );
  await expect(manager.getByTestId('tools-sidebar')).toBeVisible();
  await expect(manager.locator('#export-bookmarks')).toBeInViewport();
  // Keyboard and screen reader users land on the card too: its heading has the focus.
  await expect(
    manager.locator('#export-bookmarks').getByRole('heading', { name: 'Export Bookmarks' }),
  ).toBeFocused();
});
