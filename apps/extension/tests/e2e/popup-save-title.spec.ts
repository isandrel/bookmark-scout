/**
 * The page name under the popup search box can be edited: before a save it names the bookmark the
 * save makes, and once the page is saved it renames that bookmark, with Undo. Every debatable part
 * is a setting (Options > Behavior > Save Title), and these tests cover each one.
 */
import type { Page } from '@playwright/test';
import { expect, test, toastRegion } from './fixtures';
import { childTitles, openPopup, seedFolder, setSettings } from './popup-helpers';

const PAGE_TITLE = 'E2E Sourdough starter guide';

/** Makes the popup's current page a fixed tab, as a real popup opened over a page sees it. */
async function fakeCurrentPage(page: Page, url: string) {
  await page.addInitScript(
    ({ title, address }) => {
      chrome.tabs.query = (async () => [
        { id: 99, index: 0, windowId: 1, active: true, title, url: address },
      ]) as unknown as typeof chrome.tabs.query;
    },
    { title: PAGE_TITLE, address: url },
  );
}

/** Saves the current page into the folder matching `query` through the search box. */
async function saveByFolderName(page: Page, query: string, folderTitle: string) {
  const search = page.getByRole('combobox', { name: 'Search bookmarks, or type a folder name' });
  await search.fill(query);
  const match = page.getByTestId('folder-matches').locator('[data-slot="folder-match"]').first();
  await expect(match).toContainText(folderTitle);
  await search.press('Enter');
}

const line = (page: Page) => page.getByTestId('current-page-line');
const shownTitle = (page: Page) => page.getByTestId('save-title');
const titleInput = (page: Page) => page.getByTestId('save-title-input');

test('a save uses the edited name, and Escape puts the page title back', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, { language: 'en' });
  const { ids } = await seedFolder(extensionWorker, 'E2E Save Title New', [
    { title: 'Baking Notes', children: [] },
  ]);
  await fakeCurrentPage(page, 'https://e2e.invalid/save-title/new');
  await openPopup(page, extensionId);
  await expect(line(page)).toContainText('Page to save:');
  await expect(shownTitle(page)).toHaveText(PAGE_TITLE);

  await shownTitle(page).click();
  await titleInput(page).fill('Thrown away');
  await titleInput(page).press('Escape');
  await expect(shownTitle(page)).toHaveText(PAGE_TITLE);

  await shownTitle(page).click();
  await titleInput(page).fill('Starter, step by step');
  await titleInput(page).press('Enter');
  await expect(shownTitle(page)).toHaveText('Starter, step by step');

  await saveByFolderName(page, 'baking notes', 'Baking Notes');
  await expect
    .poll(() => childTitles(extensionWorker, ids['Baking Notes']))
    .toEqual(['Starter, step by step']);
  // Saved: the line now names the bookmark, and editing it renames that bookmark.
  await expect(line(page)).toContainText('Saved as:');
  await expect(shownTitle(page)).toHaveText('Starter, step by step');
});

test('a saved page is renamed on Enter with Undo, F2 opens the field, and clicking away keeps the name', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, { language: 'en' });
  const url = 'https://e2e.invalid/save-title/rename';
  const { folderId } = await seedFolder(extensionWorker, 'E2E Save Title Rename', [
    { title: 'Old bookmark name', url },
  ]);
  await fakeCurrentPage(page, url);
  await openPopup(page, extensionId);
  await expect(line(page)).toContainText('Saved as:');
  await expect(shownTitle(page)).toHaveText('Old bookmark name');

  // By default, focus leaving the field changes nothing.
  await page.keyboard.press('F2');
  await expect(titleInput(page)).toBeFocused();
  await titleInput(page).fill('Not kept');
  await page.getByRole('combobox', { name: 'Search bookmarks, or type a folder name' }).click();
  await expect(shownTitle(page)).toHaveText('Old bookmark name');
  expect(await childTitles(extensionWorker, folderId)).toEqual(['Old bookmark name']);

  await page.keyboard.press('F2');
  await titleInput(page).fill('New bookmark name');
  await titleInput(page).press('Enter');
  await expect.poll(() => childTitles(extensionWorker, folderId)).toEqual(['New bookmark name']);
  await expect(shownTitle(page)).toHaveText('New bookmark name');
  const toast = toastRegion(page);
  await expect(toast.getByText('Bookmark Renamed')).toBeVisible();

  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => childTitles(extensionWorker, folderId)).toEqual(['Old bookmark name']);
});

test('set to rename on blur, clicking away renames the saved page', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, { language: 'en', saveTitleRenameCommit: 'blur' });
  const url = 'https://e2e.invalid/save-title/blur';
  const { folderId } = await seedFolder(extensionWorker, 'E2E Save Title Blur', [
    { title: 'Before blur', url },
  ]);
  await fakeCurrentPage(page, url);
  await openPopup(page, extensionId);

  await shownTitle(page).click();
  await titleInput(page).fill('After blur');
  await page.getByRole('combobox', { name: 'Search bookmarks, or type a folder name' }).click();
  await expect.poll(() => childTitles(extensionWorker, folderId)).toEqual(['After blur']);
});

test('saving again into the same folder renames the bookmark there, or leaves it when set to skip', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, { language: 'en', saveTitleSavedSource: 'page' });
  const url = 'https://e2e.invalid/save-title/again';
  const { ids } = await seedFolder(extensionWorker, 'E2E Save Title Again', [
    { title: 'Pastry Shelf', children: [{ title: 'First name', url }] },
  ]);
  const shelf = ids['Pastry Shelf'];
  await fakeCurrentPage(page, url);
  await openPopup(page, extensionId);
  // Set to show the page title, a saved page names the next save, like a new one.
  await expect(line(page)).toContainText('Page to save:');
  await expect(shownTitle(page)).toHaveText(PAGE_TITLE);

  await shownTitle(page).click();
  await titleInput(page).fill('Second name');
  await titleInput(page).press('Enter');
  await saveByFolderName(page, 'pastry shelf', 'Pastry Shelf');
  await expect.poll(() => childTitles(extensionWorker, shelf)).toEqual(['Second name']);
  await expect(toastRegion(page).getByText('Bookmark Renamed')).toBeVisible();

  await setSettings(extensionWorker, { saveTitleDuplicateSave: 'skip' });
  await page.reload();
  await shownTitle(page).click();
  await titleInput(page).fill('Third name');
  await titleInput(page).press('Enter');
  await saveByFolderName(page, 'pastry shelf', 'Pastry Shelf');
  await expect(toastRegion(page).getByText(/is already in "Pastry Shelf"/)).toBeVisible();
  expect(await childTitles(extensionWorker, shelf)).toEqual(['Second name']);
});

test('set to rename every folder, a page saved twice takes the new name in both', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, { language: 'en', saveTitleMultiSavedTarget: 'all' });
  const url = 'https://e2e.invalid/save-title/twice';
  const { ids } = await seedFolder(extensionWorker, 'E2E Save Title Twice', [
    { title: 'Shelf One', children: [{ title: 'Copy name', url }] },
    { title: 'Shelf Two', children: [{ title: 'Copy name', url }] },
  ]);
  await fakeCurrentPage(page, url);
  await openPopup(page, extensionId);

  await shownTitle(page).click();
  await titleInput(page).fill('One name for both');
  await titleInput(page).press('Enter');
  await expect
    .poll(() => childTitles(extensionWorker, ids['Shelf One']))
    .toEqual(['One name for both']);
  await expect
    .poll(() => childTitles(extensionWorker, ids['Shelf Two']))
    .toEqual(['One name for both']);
});

test('with editing off, the page name is plain text and F2 does nothing', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, { language: 'en', saveTitleEditable: false });
  await fakeCurrentPage(page, 'https://e2e.invalid/save-title/off');
  await openPopup(page, extensionId);
  await expect(line(page)).toHaveText(`Page to save: ${PAGE_TITLE}`);
  await expect(shownTitle(page)).toHaveCount(0);
  await page.keyboard.press('F2');
  await expect(titleInput(page)).toHaveCount(0);
});
