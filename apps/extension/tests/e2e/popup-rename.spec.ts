/**
 * Rename on a popup tree row: the row's name becomes a field in place. Enter and the check button
 * rename the bookmark or folder, with Undo; Escape puts the name back; and clicking elsewhere
 * does what Rename a Saved Page says. Focus comes back to the row, and an Enter still held down
 * there opens nothing.
 */
import type { Locator, Page } from '@playwright/test';
import { expect, test, toastRegion } from './fixtures';
import { bookmarkRow, childTitles, folderRow, openPopup, seedFolder } from './popup-helpers';
import { setSettings } from './storage';

const field = (page: Page) => page.getByTestId('row-rename-input');

async function startRename(row: Locator) {
  await row.hover();
  await row.getByRole('button', { name: 'Rename' }).click();
}

test('Rename on a row changes a bookmark or folder name in place, with Undo', async ({
  extensionId,
  extensionWorker,
  page,
  context,
}) => {
  await setSettings(extensionWorker, { language: 'en', popupExpandOnOpen: 'bookmarks_bar' });
  const { folderId, barId } = await seedFolder(extensionWorker, 'E2E Rename', [
    { title: 'Old bookmark name', url: 'https://e2e.invalid/rename' },
  ]);
  await openPopup(page, extensionId);
  await folderRow(page, 'E2E Rename').click();

  // The whole name is selected, so typing replaces it.
  await startRename(bookmarkRow(page, 'Old bookmark name'));
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('New bookmark name');
  const pages = context.pages().length;
  await page.keyboard.down('Enter');
  const renamed = bookmarkRow(page, 'New bookmark name');
  await expect(renamed.getByRole('treeitem')).toBeFocused();
  // Playwright repeats the key while it is held; the row's link must not open for it.
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  expect(context.pages()).toHaveLength(pages);
  await expect.poll(() => childTitles(extensionWorker, folderId)).toEqual(['New bookmark name']);
  await expect(toastRegion(page)).toContainText('Now "New bookmark name" in "E2E Rename"');
  await toastRegion(page).getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => childTitles(extensionWorker, folderId)).toEqual(['Old bookmark name']);

  // A folder, from its right-click menu, with the check button.
  await folderRow(page, 'E2E Rename').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await expect(field(page)).toBeFocused();
  await field(page).fill('E2E Renamed Folder');
  await page.getByTestId('row-rename-confirm').click();
  await expect(folderRow(page, 'E2E Renamed Folder')).toBeVisible();
  await expect(toastRegion(page)).toContainText('Folder Renamed');
  await expect
    .poll(() => childTitles(extensionWorker, barId))
    .toEqual(expect.arrayContaining(['E2E Renamed Folder']));

  // Escape and an empty name change nothing, and a permanent folder has no Rename.
  await startRename(folderRow(page, 'E2E Renamed Folder'));
  await field(page).fill('Thrown away');
  await field(page).press('Escape');
  await startRename(folderRow(page, 'E2E Renamed Folder'));
  await field(page).fill('  ');
  await field(page).press('Enter');
  await expect(folderRow(page, 'E2E Renamed Folder')).toBeVisible();
  expect(await childTitles(extensionWorker, barId)).toContain('E2E Renamed Folder');
  const bar = page.locator('.folder-item').first();
  await bar.hover();
  await expect(bar.getByRole('button', { name: 'Rename' })).toHaveCount(0);
});

test('clicking away from a row’s name puts it back, or renames when Rename a Saved Page says so', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, { language: 'en', popupExpandOnOpen: 'bookmarks_bar' });
  const { folderId } = await seedFolder(extensionWorker, 'E2E Rename Blur', [
    { title: 'Kept name', url: 'https://e2e.invalid/rename-blur' },
  ]);
  const search = page.getByRole('combobox', { name: 'Search bookmarks, or type a folder name' });
  await openPopup(page, extensionId);
  await folderRow(page, 'E2E Rename Blur').click();

  await startRename(bookmarkRow(page, 'Kept name'));
  await field(page).fill('Typed and left');
  await search.click();
  await expect(bookmarkRow(page, 'Kept name')).toBeVisible();
  await expect(search).toBeFocused();
  expect(await childTitles(extensionWorker, folderId)).toEqual(['Kept name']);

  await setSettings(extensionWorker, { saveTitleRenameCommit: 'blur' });
  await startRename(bookmarkRow(page, 'Kept name'));
  await field(page).fill('Renamed by leaving');
  await search.click();
  await expect(bookmarkRow(page, 'Renamed by leaving')).toBeVisible();
  await expect.poll(() => childTitles(extensionWorker, folderId)).toEqual(['Renamed by leaving']);
});
