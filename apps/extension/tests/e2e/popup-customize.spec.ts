/**
 * The popup and side panel as the user arranges them in Options: the tree rows' actions (buttons,
 * ⋯ and right-click menus from the action registry), the order and visibility of the parts below
 * the search row, the toolbar buttons, Expand on Open, Tree Density, and the hover card's delay
 * and details.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { openOptionsTab } from './options-helpers';
import { bookmarkRow, childTitles, folderRow, openPopup, seedFolder } from './popup-helpers';
import { readSettings, readStored, STORAGE_ITEMS, setSettings, writeStored } from './storage';

const searchBox = (page: Page) =>
  page.getByRole('combobox', { name: 'Search bookmarks, or type a folder name' });

/** The names of the open menu's items, in order. */
async function menuItemNames(page: Page): Promise<string[]> {
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  return (await menu.getByRole('menuitem').allTextContents()).map((name) => name.trim());
}

test('a popup row ⋯ menu lists the configured actions and hiding one in Options removes it', async ({
  extensionId,
  extensionWorker,
  page,
  context,
}) => {
  await setSettings(extensionWorker, { language: 'en' });
  await seedFolder(extensionWorker, 'E2E Row Menu', [
    { title: 'Row Menu Link', url: 'https://row-menu.e2e.invalid/' },
  ]);
  await openPopup(page, extensionId);
  await searchBox(page).fill('Row Menu Link');
  const row = bookmarkRow(page, 'Row Menu Link');
  await expect(row).toBeVisible();

  // Delete and Rename stay the row's buttons; the open commands are in ⋯.
  await row.hover();
  await expect(row.getByRole('button', { name: 'Delete bookmark' })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Rename' })).toBeVisible();
  const menuButton = row.getByRole('button', { name: 'Open menu' });
  await menuButton.click();
  expect(await menuItemNames(page)).toEqual(
    expect.arrayContaining(['Open in new tab', 'Open in new window']),
  );
  // The ⋯ button opens the tree's shared menu at itself, and pressing it again closes the menu.
  await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
  // The open menu covers the page, so this press lands outside it, as a user's would.
  await menuButton.click({ force: true });
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await menuButton.click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menuButton).toBeFocused();

  // Right-clicking lists every action, Delete included.
  await row.click({ button: 'right' });
  const all = await menuItemNames(page);
  expect(all[0]).toBe('Delete bookmark');
  expect(all).toContain('Open in new window');
  await page.keyboard.press('Escape');

  const options = await context.newPage();
  await openOptionsTab(options, extensionId, 'Behavior');
  const panel = options.getByTestId('popup-menu-bookmark');
  await panel.getByRole('checkbox', { name: 'Open in new window' }).click();
  await expect
    .poll(async () => (await readSettings(extensionWorker)).popupBookmarkMenu)
    .not.toContain('openInNewWindow');

  await page.reload();
  await searchBox(page).fill('Row Menu Link');
  await row.hover();
  await row.getByRole('button', { name: 'Open menu' }).click();
  const names = await menuItemNames(page);
  expect(names).toContain('Open in new tab');
  expect(names).not.toContain('Open in new window');
  await page.keyboard.press('Escape');

  // Hiding Delete leaves Rename as the row's first button, then the next command.
  await panel.getByRole('checkbox', { name: 'Delete' }).click();
  await page.reload();
  await searchBox(page).fill('Row Menu Link');
  await row.hover();
  await expect(row.getByRole('button', { name: 'Delete bookmark' })).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Rename' })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Open in new tab' })).toBeVisible();
});

test('popup sections follow the order set in Options, in the popup and the side panel', async ({
  extensionId,
  extensionWorker,
  page,
  context,
}) => {
  await setSettings(extensionWorker, { language: 'en' });
  await seedFolder(extensionWorker, 'E2E Sections', [
    { title: 'Sections Link', url: 'https://sections.e2e.invalid/' },
  ]);

  const options = await context.newPage();
  await openOptionsTab(options, extensionId, 'Appearance');
  const panel = options.getByTestId('popup-layout-popupSections');
  // The handle is also a menu button with the moves, so this works from the keyboard too.
  await panel.getByRole('button', { name: 'Reorder Key hints' }).click();
  await options.getByRole('menuitem', { name: 'Move to top' }).click();
  // The bookmark tree cannot be hidden.
  await expect(panel.getByRole('checkbox', { name: 'Bookmarks' })).toBeDisabled();
  await expect
    .poll(async () => ((await readSettings(extensionWorker)).popupSections as string[])?.[0])
    .toBe('hintBar');

  for (const surface of ['popup', 'sidepanel'] as const) {
    await page.goto(`chrome-extension://${extensionId}/${surface}.html`);
    const hints = page.getByTestId('popup-hint-bar');
    const tree = page.getByRole('tree');
    await expect(hints).toBeVisible();
    await expect(tree).toBeVisible();
    const hintsBox = await hints.boundingBox();
    const treeBox = await tree.boundingBox();
    if (!hintsBox || !treeBox) throw new Error(`No hint bar or tree box in the ${surface}`);
    expect(hintsBox.y, surface).toBeLessThan(treeBox.y);
  }

  // Hiding a part removes it.
  await panel.getByRole('checkbox', { name: 'Key hints' }).click();
  await page.reload();
  await expect(page.getByRole('tree')).toBeVisible();
  await expect(page.getByTestId('popup-hint-bar')).toHaveCount(0);
});

test('a toolbar button hidden in Options leaves the popup', async ({
  extensionId,
  extensionWorker,
  page,
  context,
}) => {
  await setSettings(extensionWorker, { language: 'en' });
  await openPopup(page, extensionId);
  await expect(page.getByRole('button', { name: 'Dark mode' })).toBeVisible();

  const options = await context.newPage();
  await openOptionsTab(options, extensionId, 'Appearance');
  const panel = options.getByTestId('popup-layout-popupToolbarButtons');
  await panel.getByRole('checkbox', { name: 'Theme' }).click();
  await expect
    .poll(async () => (await readSettings(extensionWorker)).popupToolbarButtons)
    .not.toContain('theme');

  await page.reload();
  await expect(page.getByRole('button', { name: 'Open bookmark manager' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dark mode' })).toHaveCount(0);
});

test('Folders only hides web bookmarks and keeps the folder path', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  const seeded = await seedFolder(extensionWorker, 'E2E Folders Only', [
    {
      title: 'Nested Folder',
      children: [{ title: 'Nested Link', url: 'https://nested.e2e.invalid/' }],
    },
    { title: 'Top Link', url: 'https://top.e2e.invalid/' },
  ]);
  await setSettings(extensionWorker, { language: 'en' });
  await openPopup(page, extensionId);

  const bar = folderRow(page, seeded.barTitle);
  await bar.click();
  await folderRow(page, 'E2E Folders Only').click();
  await folderRow(page, 'Nested Folder').click();
  await expect(bookmarkRow(page, 'Top Link')).toBeVisible();
  await expect(bookmarkRow(page, 'Nested Link')).toBeVisible();

  const toggle = page.getByTestId('popup-folders-only');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await readSettings(extensionWorker)).popupFoldersOnly).toBe(true);
  await expect(bookmarkRow(page, 'Top Link')).toHaveCount(0);
  await expect(bookmarkRow(page, 'Nested Link')).toHaveCount(0);
  await expect(folderRow(page, 'Nested Folder')).toBeVisible();

  // It stays on across opens; turning it off brings the bookmarks back in the same place.
  await page.reload();
  const restored = page.getByTestId('popup-folders-only');
  await expect(restored).toHaveAttribute('aria-pressed', 'true');
  await folderRow(page, seeded.barTitle).click();
  await folderRow(page, 'E2E Folders Only').click();
  await folderRow(page, 'Nested Folder').click();
  await expect(bookmarkRow(page, 'Top Link')).toHaveCount(0);
  await expect(bookmarkRow(page, 'Nested Link')).toHaveCount(0);
  await restored.click();
  await expect(bookmarkRow(page, 'Top Link')).toBeVisible();
  await expect(bookmarkRow(page, 'Nested Link')).toBeVisible();
});

test('Expand on Open opens the bookmarks bar, or the folders left open last time', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  const seeded = await seedFolder(extensionWorker, 'E2E Expand Open', [
    { title: 'Expand Inner', children: [{ title: 'Expand Deep Link', url: 'https://x.invalid/' }] },
  ]);

  // The default opens nothing.
  await setSettings(extensionWorker, { language: 'en' });
  await openPopup(page, extensionId);
  await expect(folderRow(page, seeded.barTitle)).toBeVisible();
  await expect(folderRow(page, 'E2E Expand Open')).toHaveCount(0);

  await setSettings(extensionWorker, { popupExpandOnOpen: 'bookmarks_bar' });
  await page.reload();
  await expect(folderRow(page, 'E2E Expand Open')).toBeVisible();
  await expect(folderRow(page, 'Expand Inner')).toHaveCount(0);

  // As last left: the folders open when the popup closed come back. The open page remembers the
  // bookmarks bar it opened as soon as it sees the setting change, so wait for that before reloading.
  const expandedFolders = () =>
    extensionWorker.evaluate(
      async (key) => JSON.stringify(await chrome.storage.local.get(key)),
      'ui.popup-expanded-folders',
    );
  await setSettings(extensionWorker, { popupExpandOnOpen: 'last' });
  await expect.poll(expandedFolders).toContain(seeded.barId as string);
  await page.reload();
  await folderRow(page, 'E2E Expand Open').click();
  await folderRow(page, 'Expand Inner').click();
  await expect(bookmarkRow(page, 'Expand Deep Link')).toBeVisible();
  await expect.poll(expandedFolders).toContain(seeded.ids['Expand Inner'] as string);
  await page.reload();
  await expect(bookmarkRow(page, 'Expand Deep Link')).toBeVisible();
});

test('Expand on Open opens the saved folder path, and opens nothing when that folder is gone', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  // Enough siblings that the saved folder starts well below the tree's visible area.
  const filler = Array.from({ length: 30 }, (_, index) => ({
    title: `Filler ${String(index).padStart(2, '0')}`,
  }));
  const seeded = await seedFolder(extensionWorker, 'E2E Saved Path', [
    ...filler,
    { title: 'Saved Inner' },
  ]);
  const innerId = seeded.ids['Saved Inner'] as string;

  await setSettings(extensionWorker, { language: 'en', popupExpandOnOpen: 'last_saved' });
  await openPopup(page, extensionId);
  await expect
    .poll(() => readStored(extensionWorker, STORAGE_ITEMS.popupLastSavedFolder))
    .toBeFalsy();

  await folderRow(page, seeded.barTitle).click();
  await folderRow(page, 'E2E Saved Path').click();
  const inner = folderRow(page, 'Saved Inner');
  await expect(inner).toBeVisible();
  await inner.hover();
  await inner.getByRole('button', { name: 'Add current page' }).click();
  await expect.poll(() => childTitles(extensionWorker, innerId)).toHaveLength(1);

  // Only the target folder is kept: its path is found again from the current tree on open.
  await expect
    .poll(() => readStored<string>(extensionWorker, STORAGE_ITEMS.popupLastSavedFolder))
    .toBe(innerId);

  // Later expansion changes do not overwrite what the successful save recorded.
  await folderRow(page, seeded.barTitle).click();
  await expect(folderRow(page, 'Saved Inner')).toHaveCount(0);
  await expect
    .poll(() => readStored<string>(extensionWorker, STORAGE_ITEMS.popupLastSavedFolder))
    .toBe(innerId);

  await page.reload();
  await expect(folderRow(page, 'E2E Saved Path')).toBeVisible();
  await expect(folderRow(page, 'Saved Inner')).toBeInViewport();
  const scroll = page.locator('[data-slot="popup-tree-scroll"]');
  await expect.poll(() => scroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);

  // With the saved folder gone, fall back to the original behavior: open no folders.
  await extensionWorker.evaluate((id) => chrome.bookmarks.removeTree(id), innerId);
  await page.reload();
  await expect(folderRow(page, seeded.barTitle)).toBeVisible();
  await expect(folderRow(page, 'E2E Saved Path')).toHaveCount(0);
  await expect(folderRow(page, 'Saved Inner')).toHaveCount(0);
});

test('compact tree density makes popup rows shorter', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, { language: 'en' });
  const seeded = await seedFolder(extensionWorker, 'E2E Density', []);
  await openPopup(page, extensionId);
  const bar = folderRow(page, seeded.barTitle);
  await expect(bar).toBeVisible();
  const comfortable = (await bar.boundingBox())?.height ?? 0;

  await setSettings(extensionWorker, { treeDensity: 'compact' });
  await expect(page.locator('[data-slot="popup-tree"]')).toHaveAttribute('data-density', 'compact');
  await expect.poll(async () => (await bar.boundingBox())?.height ?? 0).toBeLessThan(comfortable);
});

test('hover card delay and details follow their settings', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, {
    language: 'en',
    // Longer than the default, so a card open at the default delay would show the setting ignored.
    hoverCardOpenDelayMs: 1500,
    hoverCardFields: ['summary', 'title', '!address', '!cover', '!tags', '!folder', '!dateAdded'],
  });
  const seeded = await seedFolder(extensionWorker, 'E2E Hover Fields', [
    { title: 'Hover fields link', url: 'https://fields.hover.e2e.invalid/' },
  ]);
  await writeStored(extensionWorker, STORAGE_ITEMS.bookmarkMetadata, {
    [seeded.ids['Hover fields link'] as string]: { tags: ['hidden-tag'], summary: 'Shown first' },
  });
  await openPopup(page, extensionId);
  await searchBox(page).fill('Hover fields link');
  const row = bookmarkRow(page, 'Hover fields link');
  await expect(row).toBeVisible();

  await row.hover();
  const card = page.getByTestId('bookmark-hover-card');
  await page.waitForTimeout(1000);
  await expect(card).toHaveCount(0);
  await expect(card).toBeVisible();
  await expect(card.getByTestId('bookmark-hover-card-summary')).toHaveText('Shown first');
  await expect(card.getByTestId('bookmark-hover-card-title')).toBeVisible();
  // The summary comes before the title, and what the setting leaves out is not shown.
  const summaryBox = await card.getByTestId('bookmark-hover-card-summary').boundingBox();
  const titleBox = await card.getByTestId('bookmark-hover-card-title').boundingBox();
  expect(summaryBox?.y ?? 0).toBeLessThan(titleBox?.y ?? 0);
  await expect(card.getByTestId('bookmark-hover-card-url')).toHaveCount(0);
  await expect(card.getByTestId('bookmark-hover-card-folder')).toHaveCount(0);
  await expect(card.getByText('hidden-tag')).toHaveCount(0);
});

test('the Settings buttons in the popup and the manager open the options page', async ({
  extensionId,
  extensionWorker,
  page,
  context,
}) => {
  await setSettings(extensionWorker, { language: 'en' });
  await openPopup(page, extensionId);
  // Off by default, so the popup keeps today's buttons.
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toHaveCount(0);

  await setSettings(extensionWorker, { popupToolbarButtons: ['openSettings'] });
  await page.reload();
  const [fromPopup] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('button', { name: 'Settings', exact: true }).click(),
  ]);
  await expect(fromPopup).toHaveURL(new RegExp(`^chrome-extension://${extensionId}/options.html`));
  await fromPopup.close();

  await page.goto(`chrome-extension://${extensionId}/bookmarks.html`);
  const [fromManager] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('button', { name: 'Settings', exact: true }).click(),
  ]);
  await expect(fromManager).toHaveURL(
    new RegExp(`^chrome-extension://${extensionId}/options.html`),
  );
});
