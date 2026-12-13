/**
 * Expand on Open's modes that open to one folder or bookmark: the last saved folder, the current
 * page's folder, and a folder chosen in Options. Each opens only the path to it, scrolls it into
 * view, leaves focus in the search box, and opens nothing when it is gone.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures';
import { openOptionsTab } from './options-helpers';
import { bookmarkRow, folderRow, openPopup, type SeedItem, seedFolder } from './popup-helpers';
import { readSettings, readStored, STORAGE_ITEMS, setSettings, writeStored } from './storage';

const PAGE_URL = 'https://e2e.invalid/expand-target/page';

/** Enough folders above the target that it starts below the fold. */
const FILLER: SeedItem[] = Array.from({ length: 40 }, (_, index) => ({
  title: `Filler ${String(index + 1).padStart(2, '0')}`,
  children: [],
}));

const searchBox = (page: Page) =>
  page.getByRole('combobox', { name: 'Search bookmarks, or type a folder name' });

/** A folder with filler above a nested target folder, which holds the current page. */
function seedTarget(worker: Worker) {
  return seedFolder(worker, 'E2E Expand Target', [
    ...FILLER,
    {
      title: 'Target Parent',
      children: [
        {
          title: 'Target Folder',
          children: [{ title: 'Target Page', url: PAGE_URL }],
        },
        {
          title: 'Sibling Folder',
          children: [{ title: 'Sibling Link', url: 'https://x.invalid/' }],
        },
      ],
    },
  ]);
}

/** Makes the popup's current page a fixed tab, as a real popup opened over a page sees it. */
async function fakeCurrentPage(page: Page, url: string) {
  await page.addInitScript((address) => {
    chrome.tabs.query = (async () => [
      {
        id: 99,
        index: 0,
        windowId: 1,
        active: true,
        title: 'E2E Expand Target Page',
        url: address,
      },
    ]) as unknown as typeof chrome.tabs.query;
  }, url);
}

/** The tree opened only the path to the target folder, scrolled to it, and kept the search focus. */
async function expectOpenedTo(page: Page) {
  await expect(folderRow(page, 'Target Folder')).toBeInViewport();
  await expect(bookmarkRow(page, 'Target Page')).toBeVisible();
  await expect(folderRow(page, 'Sibling Folder')).toBeVisible();
  await expect(bookmarkRow(page, 'Sibling Link')).toHaveCount(0);
  await expect(folderRow(page, 'Filler 01')).not.toBeInViewport();
  await expect(searchBox(page)).toBeFocused();
}

test('Expand on Open opens to the folder of the last save, wherever it was saved from', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  const seeded = await seedTarget(extensionWorker);
  await setSettings(extensionWorker, { language: 'en', popupExpandOnOpen: 'last_saved' });
  // As a Quick Save or the right-click menu leaves it: the folder first in the recent list.
  await writeStored(extensionWorker, STORAGE_ITEMS.recentFolders, [
    { id: seeded.ids['Target Folder'], title: 'Target Folder', lastUsed: Date.now() },
  ]);
  await openPopup(page, extensionId);
  await expectOpenedTo(page);

  // A folder deleted since opens nothing.
  await extensionWorker.evaluate(
    (id) => chrome.bookmarks.removeTree(id),
    seeded.ids['Target Folder'] as string,
  );
  await page.reload();
  await expect(folderRow(page, seeded.barTitle)).toBeVisible();
  await expect(folderRow(page, 'E2E Expand Target')).toHaveCount(0);
  await expect(searchBox(page)).toBeFocused();
});

test("Expand on Open opens to the current page's bookmark, and to nothing for a page not saved", async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  const seeded = await seedTarget(extensionWorker);
  await setSettings(extensionWorker, { language: 'en', popupExpandOnOpen: 'current_page' });
  await fakeCurrentPage(page, PAGE_URL);
  await openPopup(page, extensionId);
  await expect(bookmarkRow(page, 'Target Page')).toBeInViewport();
  await expectOpenedTo(page);

  await page.close();
  const other = await page.context().newPage();
  await fakeCurrentPage(other, 'https://e2e.invalid/expand-target/not-saved');
  await openPopup(other, extensionId);
  await expect(folderRow(other, seeded.barTitle)).toBeVisible();
  await expect(folderRow(other, 'E2E Expand Target')).toHaveCount(0);
});

test('Expand on Open opens to a folder chosen in Options, kept on this device', async ({
  extensionId,
  extensionWorker,
  page,
  context,
}) => {
  const seeded = await seedTarget(extensionWorker);
  await setSettings(extensionWorker, { language: 'en' });
  const options = await context.newPage();
  await openOptionsTab(options, extensionId, 'Behavior');
  const picker = options.getByRole('combobox', { name: 'Folder to Open To' });
  await expect(picker).toHaveCount(0);
  await options.getByRole('combobox', { name: 'Expand on Open', exact: true }).click();
  await options.getByRole('option', { name: 'A folder I choose', exact: true }).click();
  await picker.click();
  await options.getByRole('combobox', { name: 'Search...' }).fill('Target Folder');
  await options.getByRole('option', { name: /Target Folder$/ }).click();
  await expect
    .poll(async () => (await readSettings(extensionWorker)).popupExpandFolderId)
    .toBe(seeded.ids['Target Folder']);
  expect(await readStored(extensionWorker, STORAGE_ITEMS.deviceSettings)).toHaveProperty(
    'popupExpandFolderId',
  );

  await openPopup(page, extensionId);
  await expectOpenedTo(page);
});
