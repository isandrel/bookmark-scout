/**
 * Click a Folder in the Path (Behavior > Page already saved): the folders on the popup's "Already
 * saved in" line are plain text by default, and with the setting on they are buttons that show the
 * folder in the tree or open it in the manager. A deep path keeps its first and last folders, with
 * the ones in between in a menu, and a page saved in several folders lists the others in a menu.
 */
import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  bookmarkRow,
  fakeCurrentPage,
  folderRow,
  openPopup,
  type SeedItem,
  seedFolder,
} from './popup-helpers';
import { setSettings } from './storage';

const SAVED_URL = 'https://e2e.invalid/path/saved';

/** Enough folders above the targets that they start below the fold. */
const FILLER: SeedItem[] = Array.from({ length: 40 }, (_, index) => ({
  title: `Filler ${String(index + 1).padStart(2, '0')}`,
  children: [],
}));

const savedLine = (page: Page) => page.getByTestId('current-page-saved-in');
const pathFolder = (page: Page, name: string) =>
  savedLine(page).getByRole('button', { name, exact: true });
const searchBox = (page: Page) =>
  page.getByRole('combobox', { name: 'Search bookmarks, or type a folder name' });

/** The page saved in a folder four deep, and twice in one other folder. */
function seedPaths(worker: Worker) {
  return seedFolder(worker, 'E2E Path', [
    ...FILLER,
    {
      title: 'Path Middle',
      children: [
        {
          title: 'Path Deep',
          children: [
            { title: 'Deep Copy', url: SAVED_URL },
            { title: 'Deep Sibling', url: 'https://e2e.invalid/path/sibling' },
          ],
        },
      ],
    },
    {
      title: 'Path Other',
      children: [
        { title: 'Other Copy', url: SAVED_URL },
        { title: 'Other Copy Again', url: SAVED_URL },
      ],
    },
  ]);
}

test('folders of the saved page path are plain text by default, and show in the tree once set', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  const seeded = await seedPaths(extensionWorker);
  await setSettings(extensionWorker, { language: 'en' });
  await fakeCurrentPage(page, SAVED_URL);
  await openPopup(page, extensionId);
  await expect(savedLine(page)).toContainText('Path Middle / Path Deep');
  await expect(pathFolder(page, 'Path Deep')).toHaveCount(0);

  await setSettings(extensionWorker, { savedPageFolderClick: 'show_in_tree' });
  await expect(savedLine(page)).toContainText('Already saved in');
  await expect(pathFolder(page, seeded.barTitle)).toBeVisible();
  // The folder holding the bookmark opens with its contents, from a search for something else.
  await searchBox(page).fill('filler 01');
  await expect(folderRow(page, 'Filler 02')).toHaveCount(0);
  await pathFolder(page, 'Path Deep').click();
  await expect(searchBox(page)).toHaveValue('');
  const deep = page.getByRole('treeitem', { name: 'Path Deep' });
  await expect(deep).toBeInViewport();
  await expect(deep).toHaveAttribute('aria-expanded', 'true');
  await expect(folderRow(page, 'Path Deep')).toHaveAttribute('data-located', '');
  await expect(bookmarkRow(page, 'Deep Sibling')).toBeVisible();
  // Only its own path opens.
  await expect(bookmarkRow(page, 'Other Copy')).toHaveCount(0);

  // The folder between the first and the last two, from the "…" menu.
  await savedLine(page).getByTestId('saved-path-hidden').click();
  await expect(page.getByRole('menuitem')).toHaveText(['E2E Path']);
  await page.getByRole('menuitem', { name: 'E2E Path' }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(folderRow(page, 'E2E Path')).toBeInViewport();
  await expect(folderRow(page, 'E2E Path')).toHaveAttribute('data-located', '');

  // The other folder with the page, listed once though it holds two copies; by keyboard.
  const others = savedLine(page).getByTestId('saved-path-others');
  await expect(others).toHaveText('+1');
  await others.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem')).toHaveText([
    `${seeded.barTitle} / E2E Path / Path Other`,
  ]);
  await page.getByRole('menuitem').press('Enter');
  await expect(folderRow(page, 'Path Other')).toBeInViewport();
  await expect(bookmarkRow(page, 'Other Copy Again')).toBeVisible();
});

test('set to the manager, a folder of the saved page path opens there', async ({
  context,
  extensionId,
  extensionWorker,
  page,
}) => {
  const seeded = await seedPaths(extensionWorker);
  await setSettings(extensionWorker, { language: 'en', savedPageFolderClick: 'open_manager' });
  await fakeCurrentPage(page, SAVED_URL);
  await openPopup(page, extensionId);
  const opened = context.waitForEvent('page');
  await pathFolder(page, 'Path Middle').click();
  const manager = await opened;
  await expect(manager).toHaveURL(
    new RegExp(`bookmarks\\.html\\?id=${seeded.ids['Path Middle']}$`),
  );
  await expect(manager.getByTestId('breadcrumb').locator('[aria-current="page"]')).toHaveText(
    'Path Middle',
  );
});

test('a long path fits the narrowest popup, its last folder still readable', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  const long = 'A folder with quite a long name';
  await seedFolder(extensionWorker, `${long} 1`, [
    {
      title: `${long} 2`,
      children: [
        { title: `${long} 3`, children: [{ title: 'Long Copy', url: SAVED_URL }] },
        { title: `${long} 4`, children: [{ title: 'Long Copy', url: SAVED_URL }] },
      ],
    },
  ]);
  for (const language of ['en', 'fr', 'ja'] as const) {
    await setSettings(extensionWorker, {
      language,
      popupWidth: 300,
      savedPageFolderClick: 'show_in_tree',
    });
    await fakeCurrentPage(page, SAVED_URL);
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(page.locator('html')).toHaveAttribute('lang', language);
    const line = savedLine(page);
    const frame = await line.boundingBox();
    if (!frame) throw new Error('No line');
    expect(frame.height).toBeLessThanOrEqual(25);
    let end = frame.x;
    for (const button of await line.getByRole('button').all()) {
      const box = await button.boundingBox();
      if (!box) throw new Error('A button of the line is not shown');
      expect(box.x, 'buttons do not overlap').toBeGreaterThanOrEqual(end - 0.5);
      end = box.x + box.width;
    }
    expect(end).toBeLessThanOrEqual(frame.x + frame.width);
    const last = await line.getByRole('button', { name: `${long} 3` }).boundingBox();
    expect(last?.width).toBeGreaterThanOrEqual(32);
  }
});
