/**
 * New Bookmark Position (Options > Saving & Search > Saving) decides whether a page the user saves
 * goes to the bottom of its folder, as browsers do and the default, or to the top.
 */
import { dropData } from './file-drop';
import { expect, test, toastRegion } from './fixtures';
import { openOptionsTab } from './options-helpers';
import { childTitles, folderRow, openPopup, seedFolder, setSettings } from './popup-helpers';
import {
  clickToastButton,
  finishedRecord,
  pressShortcut,
  startQuickSaveServer,
  toastButtons,
} from './quick-save-helpers';

test.use({ grantPermissions: ['tabs'], grantWebHostAccess: true });

const RESIDENTS = [
  { title: 'First resident', url: 'https://e2e.invalid/position/first' },
  { title: 'Second resident', url: 'https://e2e.invalid/position/second' },
];
const RESIDENT_TITLES = RESIDENTS.map(({ title }) => title);

test('a page saved in the popup goes to the bottom of its folder, or the top once Options says so', async ({
  context,
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, { language: 'en' });
  const lower = await seedFolder(extensionWorker, 'Harbour Notes', RESIDENTS);
  const upper = await seedFolder(extensionWorker, 'Lighthouse Notes', RESIDENTS);
  await openPopup(page, extensionId);
  const title = await page.title();
  const save = async (query: string) => {
    const search = page.getByRole('combobox', { name: 'Search bookmarks, or type a folder name' });
    await search.fill(query);
    const match = page.getByTestId('folder-matches').locator('[data-slot="folder-match"]').first();
    await expect(match).toContainText(query);
    await search.press('Enter');
  };

  await save('Harbour Notes');
  await expect
    .poll(() => childTitles(extensionWorker, lower.folderId))
    .toEqual([...RESIDENT_TITLES, title]);

  const options = await context.newPage();
  await openOptionsTab(options, extensionId, 'Saving & Search');
  const position = options.getByRole('combobox', { name: 'New Bookmark Position', exact: true });
  await expect(position).toContainText('Bottom of the folder');
  await position.click();
  await options.getByRole('option', { name: 'Top of the folder', exact: true }).click();
  await expect(position).toContainText('Top of the folder');
  await options.close();

  await save('Lighthouse Notes');
  await expect
    .poll(() => childTitles(extensionWorker, upper.folderId))
    .toEqual([title, ...RESIDENT_TITLES]);
});

test('quick save and its Move to put the page at the top of the folder', async ({
  context,
  extensionWorker,
}) => {
  await setSettings(extensionWorker, { language: 'en', savePosition: 'top' });
  const react = await seedFolder(extensionWorker, 'React', [
    { title: 'React hooks reference', url: 'https://react.e2e.invalid/reference/hooks' },
  ]);
  const frontend = await seedFolder(extensionWorker, 'Frontend', [
    { title: 'Hooks and components', url: 'https://frontend.e2e.invalid/hooks' },
  ]);
  const server = await startQuickSaveServer();
  try {
    const page = await context.newPage();
    await page.goto(`${server.origin}/articles/React-hooks-patterns`);
    await expect(page).toHaveTitle('React hooks patterns');

    await pressShortcut(extensionWorker, page, 'quick-save');
    expect(await finishedRecord(extensionWorker)).toMatchObject({ folderId: react.folderId });
    expect(await childTitles(extensionWorker, react.folderId)).toEqual([
      'React hooks patterns',
      'React hooks reference',
    ]);

    await expect.poll(() => toastButtons(page)).toContain('Frontend');
    await clickToastButton(page, 'Frontend');
    await expect
      .poll(() => childTitles(extensionWorker, frontend.folderId))
      .toEqual(['React hooks patterns', 'Hooks and components']);
  } finally {
    await server.close();
  }
});

test('links dropped on a side panel folder go to its top, in order', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, {
    language: 'en',
    folderMatchesEnabled: false,
    savePosition: 'top',
  });
  const inbox = await seedFolder(extensionWorker, 'Position Drop Inbox', RESIDENTS);
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await page
    .getByRole('combobox', { name: 'Search bookmarks, or type a folder name' })
    .fill('Position Drop');
  await expect(page.locator('mark').first()).toBeVisible();

  const links = ['https://e2e.invalid/position/one', 'https://e2e.invalid/position/two'];
  await dropData(
    page,
    folderRow(page, 'Position Drop Inbox').locator('[data-slot="drag-handle"]'),
    { 'text/uri-list': links.join('\r\n'), 'text/plain': links.join('\n') },
  );
  await expect(toastRegion(page).getByText(/Added 2 bookmarks$/)).toBeVisible();
  const urls = await extensionWorker.evaluate(
    async (id) => (await chrome.bookmarks.getChildren(id)).map((node) => node.url),
    inbox.folderId,
  );
  expect(urls).toEqual([...links, ...RESIDENTS.map(({ url }) => url)]);
});
