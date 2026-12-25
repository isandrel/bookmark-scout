/**
 * Delete Button (Behavior > Page already saved): off by default; on, the popup's "Already saved in"
 * line ends in a button that deletes the page's bookmark, asking first while the setting for that
 * is on, with Undo. A page saved more than once asks which copy, or all of them, and focus never
 * falls out of the page.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { childTitles, fakeCurrentPage, openPopup, seedFolder } from './popup-helpers';
import { setSettings } from './storage';

const SAVED_URL = 'https://e2e.invalid/delete/saved';

const savedLine = (page: Page) => page.getByTestId('current-page-saved-in');
const deleteButton = (page: Page) => page.getByTestId('delete-saved-page');
const searchBox = (page: Page) =>
  page.getByRole('combobox', { name: 'Search bookmarks, or type a folder name' });

test('the delete button, off by default, deletes the saved page after asking, and Undo restores it', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  const seeded = await seedFolder(extensionWorker, 'E2E Delete', [
    { title: 'Before', url: 'https://e2e.invalid/delete/before' },
    { title: 'Saved Page', url: SAVED_URL },
    { title: 'After', url: 'https://e2e.invalid/delete/after' },
  ]);
  const titles = () => childTitles(extensionWorker, seeded.folderId);
  await setSettings(extensionWorker, { language: 'en', confirmBeforeDelete: true });
  await fakeCurrentPage(page, SAVED_URL);
  await openPopup(page, extensionId);
  await expect(savedLine(page)).toContainText('E2E Delete');
  await expect(deleteButton(page)).toHaveCount(0);

  await setSettings(extensionWorker, { savedPageDeleteButton: true });
  await deleteButton(page).click();
  const dialog = page.getByRole('dialog', { name: 'Delete bookmark' });
  await expect(dialog).toContainText('Saved Page');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(deleteButton(page)).toBeFocused();
  expect(await titles()).toEqual(['Before', 'Saved Page', 'After']);

  await deleteButton(page).click();
  await dialog.getByRole('button', { name: 'Delete bookmark' }).click();
  await expect.poll(titles).toEqual(['Before', 'After']);
  // The page is a page to save again, and focus is back in the search box.
  await expect(savedLine(page)).toHaveCount(0);
  await expect(page.getByTestId('current-page-line')).toContainText('Page to save');
  await expect(searchBox(page)).toBeFocused();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(titles).toEqual(['Before', 'Saved Page', 'After']);
  await expect(savedLine(page)).toContainText('E2E Delete');
});

test('a page saved more than once asks which copy to delete, or all of them', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  const seeded = await seedFolder(extensionWorker, 'E2E Copies', [
    { title: 'First Folder', children: [{ title: 'First Copy', url: SAVED_URL }] },
    { title: 'Second Folder', children: [{ title: 'Second Copy', url: SAVED_URL }] },
    { title: 'Third Folder', children: [{ title: 'Third Copy', url: SAVED_URL }] },
  ]);
  const titles = async () =>
    (
      await Promise.all(
        ['First Folder', 'Second Folder', 'Third Folder'].map((name) =>
          childTitles(extensionWorker, seeded.ids[name]),
        ),
      )
    ).flat();
  await setSettings(extensionWorker, {
    language: 'en',
    confirmBeforeDelete: false,
    savedPageDeleteButton: true,
  });
  await fakeCurrentPage(page, SAVED_URL);
  await openPopup(page, extensionId);

  // Opening the menu, or leaving it, deletes nothing.
  await deleteButton(page).click();
  const copy = (folder: string, title: string) =>
    `${seeded.barTitle} / E2E Copies / ${folder} / ${title}`;
  await expect(page.getByRole('menuitem')).toHaveText([
    copy('First Folder', 'First Copy'),
    copy('Second Folder', 'Second Copy'),
    copy('Third Folder', 'Third Copy'),
    'Delete 3 items',
  ]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  expect(await titles()).toEqual(['First Copy', 'Second Copy', 'Third Copy']);

  // One copy: the others stay, the line follows, and focus stays on the button.
  await deleteButton(page).click();
  await page.getByRole('menuitem', { name: 'Second Copy' }).click();
  await expect.poll(titles).toEqual(['First Copy', 'Third Copy']);
  await expect(savedLine(page)).not.toContainText('Second Folder');
  await expect(deleteButton(page)).toBeFocused();

  // All copies at once, restored by one Undo.
  await deleteButton(page).click();
  await page.getByRole('menuitem', { name: 'Delete 2 items' }).click();
  await expect.poll(titles).toEqual([]);
  await expect(savedLine(page)).toHaveCount(0);
  await expect(searchBox(page)).toBeFocused();
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect.poll(titles).toEqual(['First Copy', 'Third Copy']);

  // Down to one copy, the menu is gone but the button is not, and focus is on it.
  await deleteButton(page).click();
  await page.getByRole('menuitem', { name: 'First Copy' }).click();
  await expect.poll(titles).toEqual(['Third Copy']);
  await expect(deleteButton(page)).not.toHaveAttribute('aria-haspopup');
  await expect(deleteButton(page)).toBeFocused();
});

test('copies in deep folders are told apart in the menu, which shows every path whole', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  const deep = (last: string) => ({
    title: last,
    children: [{ title: 'Deep Copy', url: SAVED_URL }],
  });
  await seedFolder(extensionWorker, 'E2E a folder with quite a long name', [
    { title: 'Another folder with a long name', children: [deep('Ends One'), deep('Ends Two')] },
  ]);
  await setSettings(extensionWorker, {
    language: 'en',
    popupWidth: 300,
    savedPageDeleteButton: true,
  });
  await fakeCurrentPage(page, SAVED_URL);
  await openPopup(page, extensionId);
  await deleteButton(page).click();
  for (const folder of ['Ends One', 'Ends Two']) {
    const text = page.getByRole('menuitem', { name: folder }).locator('span');
    await expect(text).toBeVisible();
    expect(await text.evaluate((span) => span.scrollWidth <= span.clientWidth)).toBe(true);
    expect(await text.evaluate((span) => getComputedStyle(span).textOverflow)).toBe('clip');
  }
});
