/**
 * Locate and After Saving: the button on the line saying where the current page is saved, and
 * its shortcut, show the page's bookmark in the whole tree (the search cleared, the folders
 * around it opened, scrolled to and highlighted), the next copy on each press; After Saving's
 * "Show the new bookmark" does the same for the bookmark a save makes, keeping the search box
 * focused. The default leaves the tree as the save found it. A recent folder's right-click menu
 * shows that folder the same way.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  bookmarkRow,
  childTitles,
  fakeCurrentPage,
  folderRow,
  openPopup,
  type SeedItem,
  seedFolder,
} from './popup-helpers';
import { STORAGE_ITEMS, setSettings, writeStored } from './storage';

const SAVED_URL = 'https://e2e.invalid/locate/saved';
const NEW_URL = 'https://e2e.invalid/locate/new';

/** Enough folders above the targets that they start below the fold. */
const FILLER: SeedItem[] = Array.from({ length: 40 }, (_, index) => ({
  title: `Filler ${String(index + 1).padStart(2, '0')}`,
  children: [],
}));

const searchBox = (page: Page) =>
  page.getByRole('combobox', { name: 'Search bookmarks, or type a folder name' });

/** The page saved twice, in two nested folders below the filler. */
function seedCopies(worker: Worker) {
  return seedFolder(worker, 'E2E Locate', [
    ...FILLER,
    {
      title: 'Locate Parent',
      children: [
        { title: 'First Folder', children: [{ title: 'First Copy', url: SAVED_URL }] },
        { title: 'Second Folder', children: [{ title: 'Second Copy', url: SAVED_URL }] },
        { title: 'Empty Folder', children: [] },
      ],
    },
  ]);
}

/** The row is scrolled into view and highlighted by Locate. */
async function expectLocated(page: Page, title: string) {
  const row = bookmarkRow(page, title);
  await expect(row).toBeInViewport();
  await expect(row).toHaveAttribute('data-located', '');
}

test('the Locate button and its shortcut show the saved page in the tree, the next copy on each press', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  const seeded = await seedCopies(extensionWorker);
  await setSettings(extensionWorker, { language: 'en' });
  await fakeCurrentPage(page, SAVED_URL);
  await openPopup(page, extensionId);
  await expect(page.getByTestId('current-page-saved-in')).toContainText('First Folder');
  await expect(folderRow(page, seeded.barTitle)).toBeVisible();
  await expect(bookmarkRow(page, 'First Copy')).toHaveCount(0);

  // The shortcut works from the search box, which keeps focus, and shows only the folders around
  // the bookmark.
  await expect(searchBox(page)).toBeFocused();
  await page.keyboard.press('F4');
  await expectLocated(page, 'First Copy');
  await expect(searchBox(page)).toBeFocused();
  await expect(folderRow(page, 'Filler 01')).not.toBeInViewport();
  await expect(folderRow(page, 'Second Folder')).toBeVisible();
  await expect(bookmarkRow(page, 'Second Copy')).toHaveCount(0);
  // Pressed again, the next copy.
  await page.keyboard.press('F4');
  await expectLocated(page, 'Second Copy');
  await expect(searchBox(page)).toBeFocused();

  // The button, from a search for something else: the search is cleared for the whole tree, and
  // the turn comes back to the first copy.
  await searchBox(page).fill('empty folder');
  await expect(bookmarkRow(page, 'First Copy')).toHaveCount(0);
  await page.getByTestId('locate-saved-page').click();
  await expect(searchBox(page)).toHaveValue('');
  await expectLocated(page, 'First Copy');
  // The highlight fades and comes off.
  await expect(bookmarkRow(page, 'First Copy')).not.toHaveAttribute('data-located');
});

test('After Saving can show the new bookmark, keeping the search box focused; by default the tree stays', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await seedCopies(extensionWorker);
  await setSettings(extensionWorker, { language: 'en' });
  await fakeCurrentPage(page, NEW_URL);
  await openPopup(page, extensionId);
  const search = searchBox(page);
  const match = page.getByTestId('folder-matches').locator('[data-slot="folder-match"]').first();

  // Default: the search and its results stay after the save.
  await search.fill('empty folder');
  await expect(match).toContainText('Empty Folder');
  await search.press('Enter');
  await expect(page.getByTestId('current-page-saved-in')).toContainText('Empty Folder');
  await expect(search).toHaveValue('empty folder');

  // Show the new bookmark: the search clears, its folders open, and it is scrolled to.
  await setSettings(extensionWorker, { popupAfterSave: 'show_bookmark' });
  await page.reload();
  await expect(bookmarkRow(page, 'E2E Current Page')).toHaveCount(0);
  await search.fill('second folder');
  await expect(match).toContainText('Second Folder');
  await search.press('Enter');
  await expect(search).toHaveValue('');
  const saved = page
    .locator('.bookmark-item')
    .filter({ hasText: 'E2E Current Page' })
    .and(page.locator('[data-located]'));
  await expect(saved).toBeInViewport();
  await expect(bookmarkRow(page, 'Second Copy')).toBeVisible();
  await expect(folderRow(page, 'Filler 01')).not.toBeInViewport();
  await expect(search).toBeFocused();
  // The cleared search is no request for recent searches, which would cover the tree.
  await expect(page.getByRole('listbox', { name: 'Recent searches' })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a recent folder’s right-click menu shows the folder in the tree, open, and saves nothing', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  const { ids } = await seedCopies(extensionWorker);
  await setSettings(extensionWorker, { language: 'en' });
  await writeStored(extensionWorker, STORAGE_ITEMS.recentFolders, [
    { id: ids['Second Folder'], title: 'Second Folder', lastUsed: Date.now() },
  ]);
  await fakeCurrentPage(page, NEW_URL);
  await openPopup(page, extensionId);
  await searchBox(page).fill('First Copy');
  await expect(bookmarkRow(page, 'First Copy')).toBeVisible();

  const chip = page.locator('[data-slot="recent-folder"]');
  const menu = page.getByTestId('recent-folder-menu');
  await chip.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Show in bookmarks' }).click();
  await expect(searchBox(page)).toHaveValue('');
  await expect(folderRow(page, 'Second Folder')).toBeInViewport();
  await expect(folderRow(page, 'Second Folder')).toHaveAttribute('data-located', '');
  await expect(bookmarkRow(page, 'Second Copy')).toBeVisible();

  // From the keyboard, and Escape closes the menu with nothing changed.
  await chip.focus();
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(chip).toBeFocused();
  expect(await childTitles(extensionWorker, ids['Second Folder'])).toEqual(['Second Copy']);
});
