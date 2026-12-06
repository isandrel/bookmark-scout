/**
 * The popup's search row at its narrowest, recent folder chips for folders with the same name,
 * folder matches that hold still under the pointer, and tooltips on tree rows.
 */
import type { Page } from '@playwright/test';
import { readConfigToml } from '../config-files';
import { expect, test, toastRegion } from './fixtures';
import {
  bookmarkRow,
  childTitles,
  folderRow,
  openPopup,
  seedFolder,
  toggleSearchOption,
} from './popup-helpers';
import {
  readSettings,
  replaceSettings,
  STORAGE_ITEMS,
  seedAIServices,
  setSettings,
  writeStored,
} from './storage';

// The harness opens the popup as a tab, which gets no activeTab, so saving the current page
// reads it through the optional tabs permission.
test.use({ grantPermissions: ['tabs'] });

const { popup } = readConfigToml('settings/appearance.toml') as {
  popup: { width: { min: number } };
};
const minTextWidth = (
  readConfigToml('ui/popup-search.toml') as { min_text_width_px: { value: number } }
).min_text_width_px.value;

type Box = { label: string; left: number; right: number; top: number; bottom: number };

/** The search row's buttons and the part of the search box left for typing. */
async function searchRowGeometry(page: Page) {
  return page.locator('[data-slot="search-row"]').evaluate((row) => {
    const box = (element: Element, label: string): Box => {
      const rect = element.getBoundingClientRect();
      return { label, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    };
    const input = row.querySelector('input') as HTMLInputElement;
    const style = getComputedStyle(input);
    const px = (value: string) => Number.parseFloat(value) || 0;
    const inputBox = box(input, 'input');
    const text: Box = {
      label: 'typing area',
      left: inputBox.left + px(style.borderLeftWidth) + px(style.paddingLeft),
      right: inputBox.right - px(style.borderRightWidth) - px(style.paddingRight),
      top: inputBox.top,
      bottom: inputBox.bottom,
    };
    const buttons = [...row.querySelectorAll('button')]
      .filter((button) => button.getBoundingClientRect().width > 0)
      .map((button) => box(button, button.getAttribute('aria-label') ?? ''));
    return { width: document.documentElement.clientWidth, text, buttons };
  });
}

const overlaps = (a: Box, b: Box) =>
  a.left < b.right - 0.5 &&
  b.left < a.right - 0.5 &&
  a.top < b.bottom - 0.5 &&
  b.top < a.bottom - 0.5;

type SidePanelCalls = {
  open: number[];
  close: number[];
  windowClose: number;
  popupOpen: number;
  setPopup: string[];
};

/** Records surface-switching API calls without opening or closing the test page. */
async function stubSidePanel(page: Page) {
  await page.addInitScript(() => {
    const calls: SidePanelCalls = {
      open: [],
      close: [],
      windowClose: 0,
      popupOpen: 0,
      setPopup: [],
    };
    (window as unknown as { __sidePanelCalls: SidePanelCalls }).__sidePanelCalls = calls;
    const sidePanel = (
      chrome as unknown as {
        sidePanel: {
          open?: (options: { tabId: number }) => Promise<void>;
          close?: (options: { tabId: number }) => Promise<void>;
        };
      }
    ).sidePanel;
    sidePanel.open = async ({ tabId }) => {
      calls.open.push(tabId);
    };
    sidePanel.close = async ({ tabId }) => {
      calls.close.push(tabId);
    };
    const action = chrome as unknown as {
      action: {
        openPopup?: () => Promise<void>;
        setPopup?: (details: { popup: string }) => Promise<void>;
      };
    };
    action.action.openPopup = async () => {
      calls.popupOpen += 1;
    };
    action.action.setPopup = async ({ popup }) => {
      calls.setPopup.push(popup);
    };
    Object.defineProperty(window, 'close', {
      configurable: true,
      value: () => {
        calls.windowClose += 1;
      },
    });
  });
}

function sidePanelCalls(page: Page) {
  return page.evaluate(
    () => (window as unknown as { __sidePanelCalls: SidePanelCalls }).__sidePanelCalls,
  );
}

async function expectSearchRowFits(page: Page) {
  // Measured after layout settles: the row decides its layout from measured widths.
  await expect
    .poll(async () => {
      const { width, text, buttons } = await searchRowGeometry(page);
      const problems: string[] = [];
      if (text.right - text.left < minTextWidth) {
        problems.push(`typing area ${Math.round(text.right - text.left)}px`);
      }
      for (const button of buttons) {
        if (button.left < 0 || button.right > width) problems.push(`${button.label} off-screen`);
        if (overlaps(button, text)) problems.push(`${button.label} covers the typing area`);
        for (const other of buttons) {
          if (other !== button && other.label < button.label && overlaps(button, other)) {
            problems.push(`${button.label} overlaps ${other.label}`);
          }
        }
      }
      return problems;
    })
    .toEqual([]);
}

for (const language of ['en', 'ja', 'zh_CN'] as const) {
  test(`[${language}] every search row control fits the narrowest popup with AI on`, async ({
    extensionId,
    extensionWorker,
    page,
  }) => {
    await replaceSettings(extensionWorker, {
      language,
      aiEnabled: true,
      aiAutoTriggerOnOpen: false,
      popupWidth: popup.width.min,
    });
    // Two services add the service switcher, the most buttons the row can show.
    await seedAIServices(extensionWorker, [
      {
        provider: 'custom',
        id: 'one',
        name: 'One',
        model: 'm',
        credentials: { baseUrl: 'https://e2e.invalid/v1' },
      },
      {
        provider: 'custom',
        id: 'two',
        name: 'Two',
        model: 'm',
        credentials: { baseUrl: 'https://e2e.invalid/v1' },
      },
    ]);
    await seedFolder(extensionWorker, 'E2E Narrow', [
      { title: 'Narrow result', url: 'https://e2e.invalid/n' },
    ]);
    await page.setViewportSize({ width: popup.width.min, height: 500 });
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    const search = page.getByRole('combobox');
    await expect(search).toBeVisible();
    await expect(page.getByTestId('ai-service-switcher')).toBeVisible();
    await page.mouse.move(0, 0);

    await expectSearchRowFits(page);
    // A search adds Clear and Expand all; the row must not need to change for them.
    await search.fill('narrow');
    await expect(bookmarkRow(page, 'Narrow result')).toBeVisible();
    await expectSearchRowFits(page);
    // Every control stays usable: the last one in the row still works.
    await toggleSearchOption(page, /Match Case|大文字|区分大小写/);
    await expect(page.getByTestId('search-options')).toBeInViewport({ ratio: 1 });
  });
}

test('recent folder chips name the parents of folders with the same title', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await replaceSettings(extensionWorker, { language: 'en' });
  const work = await seedFolder(extensionWorker, 'E2E Work', [{ title: 'Inbox', children: [] }]);
  const home = await seedFolder(extensionWorker, 'E2E Home', [{ title: 'Inbox', children: [] }]);
  const unique = await seedFolder(extensionWorker, 'E2E Unique Recent', []);
  await writeStored(extensionWorker, STORAGE_ITEMS.recentFolders, [
    { id: work.ids.Inbox, title: 'Inbox', lastUsed: 3 },
    { id: home.ids.Inbox, title: 'Inbox', lastUsed: 2 },
    { id: unique.folderId, title: 'E2E Unique Recent', lastUsed: 1 },
  ]);

  await openPopup(page, extensionId);
  const chips = page.locator('[data-slot="recent-folder"]');
  await expect(chips).toHaveCount(3);
  const workChip = page.getByRole('button', { name: 'Add to "E2E Work / Inbox"', exact: true });
  const homeChip = page.getByRole('button', { name: 'Add to "E2E Home / Inbox"', exact: true });
  await expect(workChip).toHaveText('InboxE2E Work');
  await expect(homeChip).toHaveText('InboxE2E Home');
  const tooltip = page.locator('[data-slot="tooltip"]').last();
  await workChip.hover();
  await expect(tooltip).toHaveText(`Add to "${work.barTitle} / E2E Work / Inbox"`);
  // A unique title shows no parents, but its tooltip still has the whole path.
  await page.mouse.move(0, 0);
  const uniqueChip = page.getByRole('button', { name: 'Add to "E2E Unique Recent"', exact: true });
  await expect(uniqueChip).toHaveText('E2E Unique Recent');
  await uniqueChip.hover();
  await expect(tooltip).toHaveText(`Add to "${unique.barTitle} / E2E Unique Recent"`);

  await page.mouse.move(0, 0);
  await homeChip.click();
  await expect(toastRegion(page).getByText(/Bookmark Added$/)).toBeVisible();
  await expect
    .poll(() =>
      extensionWorker.evaluate(
        async (id) => (await chrome.bookmarks.getChildren(id)).length,
        home.ids.Inbox,
      ),
    )
    .toBe(1);
});

test('Recent Folders Max limits the popup chips, and Recent Folders hides them', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await replaceSettings(extensionWorker, { language: 'en', recentFoldersMax: 2 });
  const folders = await seedFolder(extensionWorker, 'E2E Recent Max', [
    { title: 'Recent One', children: [] },
    { title: 'Recent Two', children: [] },
    { title: 'Recent Three', children: [] },
  ]);
  await writeStored(
    extensionWorker,
    STORAGE_ITEMS.recentFolders,
    ['Recent One', 'Recent Two', 'Recent Three'].map((title, index) => ({
      id: folders.ids[title],
      title,
      lastUsed: 3 - index,
    })),
  );

  await openPopup(page, extensionId);
  const chips = page.locator('[data-slot="recent-folder"]');
  await expect(chips).toHaveCount(2);
  await expect(chips).toHaveText(['Recent One', 'Recent Two']);

  await setSettings(extensionWorker, { recentFoldersMax: 3 });
  await expect(chips).toHaveCount(3);
  await setSettings(extensionWorker, { recentFoldersEnabled: false });
  await expect(chips).toHaveCount(0);
});

test('folder matches keep their order after a save while the pointer is over them', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await replaceSettings(extensionWorker, { language: 'en', recentFoldersEnabled: false });
  const seeded = await seedFolder(extensionWorker, 'E2E Hold', [
    { title: 'Holdmatch Alpha', children: [] },
    { title: 'Holdmatch Beta', children: [] },
  ]);
  await openPopup(page, extensionId);
  await page
    .getByRole('combobox', { name: 'Search bookmarks, or type a folder name' })
    .fill('holdmatch');
  const rows = page.getByTestId('folder-matches').locator('[data-slot="folder-match"]');
  const order = () =>
    rows.evaluateAll((items) => items.map((item) => item.getAttribute('data-folder-trigger')));
  await expect.poll(order).toEqual([seeded.ids['Holdmatch Alpha'], seeded.ids['Holdmatch Beta']]);

  // Saving makes Beta the most recent folder, which ranks it first; the pointer stays on it.
  await rows.nth(1).click();
  await expect(toastRegion(page).getByText(/Bookmark Added$/)).toBeVisible();
  await expect
    .poll(() =>
      extensionWorker.evaluate(
        async (id) => (await chrome.bookmarks.getChildren(id)).length,
        seeded.ids['Holdmatch Beta'],
      ),
    )
    .toBe(1);
  // Give the recent folder update time to reach the popup before checking nothing moved.
  await page.waitForTimeout(500);
  expect(await order()).toEqual([seeded.ids['Holdmatch Alpha'], seeded.ids['Holdmatch Beta']]);
  await expect(rows.nth(1)).toBeFocused();

  // Once the pointer and focus leave the list, the new ranking shows.
  await page.mouse.move(5, 5);
  await page.getByRole('combobox', { name: 'Search bookmarks, or type a folder name' }).focus();
  await expect.poll(order).toEqual([seeded.ids['Holdmatch Beta'], seeded.ids['Holdmatch Alpha']]);
});

test('tree rows show the whole title, and bookmarks their address, on hover', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  // With Show Details on Hover off; on, the hover card shows both (bookmark-hover-card.spec.ts).
  await replaceSettings(extensionWorker, {
    language: 'en',
    popupWidth: popup.width.min,
    showHoverDetails: false,
  });
  const longFolder = 'E2E A folder with a name far too long for the narrowest popup to show';
  const longTitle = 'E2E A bookmark title that keeps going well past what one popup row can show';
  const url = 'https://e2e.invalid/a/long/path?with=query';
  await seedFolder(extensionWorker, longFolder, [{ title: longTitle, url }]);
  await page.setViewportSize({ width: popup.width.min, height: 500 });
  await openPopup(page, extensionId);
  await page
    .getByRole('combobox', { name: 'Search bookmarks, or type a folder name' })
    .fill('keeps going');

  const link = bookmarkRow(page, longTitle).locator('a');
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('title', `${longTitle}\n${url}`);
  // The row really cuts the title off, which is why the tooltip is needed.
  const text = link.locator('span.truncate');
  expect(await text.evaluate((span) => span.scrollWidth > span.clientWidth)).toBe(true);
  // Nothing inside the row shows a shorter tooltip over the row's own.
  await expect(link.locator('[title]')).toHaveCount(0);
  await expect(folderRow(page, longFolder).getByRole('treeitem')).toHaveAttribute(
    'title',
    longFolder,
  );
});

test('dragging the popup corner resizes it and saves the size', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await replaceSettings(extensionWorker, { language: 'en' });
  await page.setViewportSize({ width: 900, height: 800 });
  await openPopup(page, extensionId);
  const handle = page.getByTestId('popup-resize-handle');
  await expect(handle).toBeVisible();

  const box = await handle.boundingBox();
  if (!box) throw new Error('Resize handle is not visible');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 25, y + 25, { steps: 5 });
  await page.mouse.move(x + 50, y + 50, { steps: 5 });
  await page.mouse.up();

  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.body).width))
    .toBe('450px');
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.body).height))
    .toBe('550px');
  await expect
    .poll(async () => (await readSettings(extensionWorker)).popupWidth)
    .toBe(450);
  await expect
    .poll(async () => (await readSettings(extensionWorker)).popupHeight)
    .toBe(550);

  await handle.focus();
  await handle.press('End');
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.body).width))
    .toBe('800px');
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.body).height))
    .toBe('600px');
  await expect
    .poll(async () => (await readSettings(extensionWorker)).popupWidth)
    .toBe(800);
  await expect
    .poll(async () => (await readSettings(extensionWorker)).popupHeight)
    .toBe(600);

  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(page.getByTestId('popup-resize-handle')).toHaveCount(0);
});

test('the toolbar button switches between the popup and the side panel', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, { language: 'en' });
  await stubSidePanel(page);
  await openPopup(page, extensionId);

  const toSidePanel = page.getByTestId('popup-open-side-panel');
  await expect(toSidePanel).toBeVisible();
  await toSidePanel.click();
  await expect.poll(() => sidePanelCalls(page)).toEqual({
    open: [expect.any(Number)],
    close: [],
    windowClose: 1,
    popupOpen: 0,
    setPopup: [''],
  });
  await expect
    .poll(async () => (await readSettings(extensionWorker)).defaultSurface)
    .toBe('sidePanel');

  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(toSidePanel).toHaveCount(0);
  const toPopup = page.getByTestId('popup-open-popup');
  await expect(toPopup).toBeVisible();
  await toPopup.click();
  await expect
    .poll(() => sidePanelCalls(page))
    .toMatchObject({ popupOpen: 1, setPopup: ['popup.html'] });
  await expect
    .poll(async () => {
      const calls = await sidePanelCalls(page);
      return calls.close.length + calls.windowClose;
    })
    .toBeGreaterThan(0);
  await expect.poll(async () => (await readSettings(extensionWorker)).defaultSurface).toBe('popup');
});

test('a save from the side panel closes it after the toast', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await setSettings(extensionWorker, { language: 'en' });
  const seeded = await seedFolder(extensionWorker, 'E2E Side Panel Close', [
    { title: 'Close Folder', children: [] },
  ]);
  await stubSidePanel(page);
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(page.getByTestId('popup-open-side-panel')).toHaveCount(0);
  await expect(page.getByTestId('popup-open-popup')).toBeVisible();

  const search = page.getByRole('combobox', {
    name: 'Search bookmarks, or type a folder name',
  });
  await search.fill('close folder');
  const match = page.getByTestId('folder-matches').locator('[data-slot="folder-match"]').first();
  await expect(match).toContainText('Close Folder');
  await search.press('Enter');
  await expect(toastRegion(page).getByText(/Bookmark Added$/)).toBeVisible();

  await expect
    .poll(async () => {
      const calls = await sidePanelCalls(page);
      return calls.close.length + calls.windowClose;
    })
    .toBe(1);
  await expect.poll(() => childTitles(extensionWorker, seeded.ids['Close Folder'])).toHaveLength(1);
});
