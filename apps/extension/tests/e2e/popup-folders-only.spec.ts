/**
 * Folders Only hides the bookmarks in the popup and side panel tree: the toolbar button and the
 * switch in Options > Behavior are the same setting, kept on this device. A search still shows the
 * bookmarks it finds, and showing a hidden bookmark highlights the folder it is in.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { openOptionsTab, settingRow } from './options-helpers';
import {
  bookmarkRow,
  childTitles,
  fakeCurrentPage,
  folderRow,
  openPopup,
  seedFolder,
} from './popup-helpers';
import { readSettings, setSettings } from './storage';

const SAVED_URL = 'https://e2e.invalid/folders-only/saved';

const toggle = (page: Page) => page.getByRole('button', { name: 'Show folders only', exact: true });
const searchBox = (page: Page) =>
  page.getByRole('combobox', { name: 'Search bookmarks, or type a folder name' });
const treeItem = (page: Page, title: string) => folderRow(page, title).getByRole('treeitem');
/** The first folder; each browser names it differently ("Bookmarks bar", "Favorites bar"). */
const bookmarksBar = (page: Page) => page.locator('.folder-item').first();

const ITEMS = [
  {
    title: 'Mixed Folder',
    children: [
      { title: 'Inner Folder', children: [{ title: 'Inner Link', url: SAVED_URL }] },
      { title: 'Mixed Link', url: 'https://e2e.invalid/folders-only/mixed' },
    ],
  },
  { title: 'Top Link', url: 'https://e2e.invalid/folders-only/top' },
];

test('the folders only button hides bookmarks, is remembered, and a search still finds them', async ({
  context,
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, {
    language: 'en',
    popupExpandOnOpen: 'last',
    popupToolbarButtons: ['foldersOnly'],
  });
  await seedFolder(extensionWorker, 'E2E Folders Only', ITEMS);
  await openPopup(page, extensionId);
  await bookmarksBar(page).click();
  for (const title of ['E2E Folders Only', 'Mixed Folder', 'Inner Folder']) {
    await folderRow(page, title).click();
  }
  await expect(bookmarkRow(page, 'Inner Link')).toBeVisible();
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');

  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.bookmark-item')).toHaveCount(0);
  // Folders keep their count of everything inside; one with only bookmarks has nothing to open.
  await expect(folderRow(page, 'Mixed Folder')).toContainText('(2)');
  await expect(treeItem(page, 'Mixed Folder')).toHaveAttribute('aria-expanded', 'true');
  await expect(folderRow(page, 'Inner Folder')).toContainText('(1)');
  await expect(treeItem(page, 'Inner Folder')).not.toHaveAttribute('aria-expanded');

  // Remembered on this device, and the same switch as in Options.
  await page.reload();
  await expect(folderRow(page, 'Inner Folder')).toBeVisible();
  await expect(page.locator('.bookmark-item')).toHaveCount(0);

  await searchBox(page).fill('Mixed Link');
  await expect(bookmarkRow(page, 'Mixed Link')).toBeVisible();
  await searchBox(page).press('Escape');
  await expect(page.locator('.bookmark-item')).toHaveCount(0);

  const options = await context.newPage();
  await openOptionsTab(options, extensionId, 'Behavior');
  const control = settingRow(options, 'popupFoldersOnly').getByRole('switch');
  await expect(control).toBeChecked();
  await control.click();
  await expect
    .poll(async () => (await readSettings(extensionWorker)).popupFoldersOnly)
    .not.toBe(true);
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(bookmarkRow(page, 'Mixed Link')).toBeVisible();
});

test('with folders only, showing the saved page highlights the folder it is in', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, { language: 'en', popupFoldersOnly: true });
  await seedFolder(extensionWorker, 'E2E Folders Only', [
    ...Array.from({ length: 30 }, (_, index) => ({ title: `Filler ${index + 1}`, children: [] })),
    ...ITEMS,
  ]);
  await fakeCurrentPage(page, SAVED_URL);
  await openPopup(page, extensionId);

  await page.getByRole('button', { name: /^Show in bookmarks/ }).click();
  await expect(folderRow(page, 'Inner Folder')).toBeInViewport();
  await expect(folderRow(page, 'Inner Folder')).toHaveAttribute('data-located', '');
  await expect(page.locator('.bookmark-item')).toHaveCount(0);
});

test('with folders only, Add folder and saving into a folder still work', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, { language: 'en', popupFoldersOnly: true });
  const { ids } = await seedFolder(extensionWorker, 'E2E Folders Only', ITEMS);
  await fakeCurrentPage(page, 'https://e2e.invalid/folders-only/new');
  await openPopup(page, extensionId);
  await bookmarksBar(page).click();
  await folderRow(page, 'E2E Folders Only').click();
  await folderRow(page, 'Mixed Folder').click();

  const inner = folderRow(page, 'Inner Folder');
  await inner.hover();
  await inner.getByRole('button', { name: 'Add folder' }).click();
  await page.keyboard.type('Added Folder');
  await page.keyboard.press('Enter');
  await expect(folderRow(page, 'Added Folder')).toBeVisible();

  await inner.hover();
  await inner.getByRole('button', { name: 'Add current page' }).click();
  await expect.poll(() => childTitles(extensionWorker, ids['Inner Folder'])).toHaveLength(3);
  await expect(folderRow(page, 'Inner Folder')).toContainText('(3)');
  await expect(page.locator('.bookmark-item')).toHaveCount(0);
});
