/**
 * The fixed bookmarks bar injected into web pages: it sits at the top of ordinary pages, reads the
 * browser's bookmarks bar in the background, opens links, drops the page below it, and follows the
 * popup's favicon settings.
 */
import { expect, test } from './fixtures';
import { setSettings } from './popup-helpers';

test('a web page shows the horizontal bookmarks bar and its folder menu', async ({
  extensionId,
  extensionWorker,
  page,
}) => {
  await extensionWorker.evaluate(async () => {
    const [root] = await chrome.bookmarks.getTree();
    const bar = root.children?.find((node) => node.children !== undefined);
    if (!bar) throw new Error('No bookmarks bar');
    const folder = await chrome.bookmarks.create({ parentId: bar.id, title: 'E2E Bar Folder' });
    await chrome.bookmarks.create({
      parentId: folder.id,
      title: 'E2E Nested Link',
      url: 'https://nested.e2e.invalid/',
    });
    await chrome.bookmarks.create({
      parentId: bar.id,
      title: 'E2E Bar Link',
      url: 'https://bar-link.e2e.invalid/',
    });
  });
  await page.route('https://*.e2e.invalid/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Web page</h1>' }),
  );
  await page.goto(`https://web-bar.e2e.invalid/?id=${extensionId}`);

  const bar = page.locator('[data-bookmark-scout-web-bar]');
  await expect(bar).toBeVisible();
  await expect(bar).toBeInViewport();
  const spacer = page.locator('[data-bookmark-scout-web-bar-spacer]');
  await expect(spacer).toHaveCount(1);
  await expect(spacer).toHaveCSS('height', '32px');
  const items = bar.locator('[data-slot="items"]');
  await expect(items).toHaveCSS('overflow-x', 'auto');
  await expect(items).toContainText('E2E Bar Folder');
  await expect(items).toContainText('E2E Bar Link');

  const folder = items.locator('button', { hasText: 'E2E Bar Folder' });
  await expect(folder.locator('[data-icon-source="folder"]')).toBeVisible();
  const fallback = items.locator('a', { hasText: 'E2E Bar Link' }).locator('[data-icon-source]');
  await expect(fallback).toHaveAttribute('data-icon-source', 'fallback');
  await folder.click();
  const menu = bar.locator('[data-slot="menu"]');
  await expect(menu).toBeVisible();
  await expect(menu).toContainText('E2E Nested Link');

  const popupPromise = page.waitForEvent('popup');
  await items.locator('a', { hasText: 'E2E Bar Link' }).click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL('https://bar-link.e2e.invalid/');
  await popup.close();
});

test.describe('web bar favicon settings', () => {
  test.use({ grantPermissions: ['favicon'] });

  test('links use the popup icon source and size, and Hide favicons hides only site icons', async ({
    extensionId,
    extensionWorker,
    page,
  }) => {
    await extensionWorker.evaluate(async () => {
      const [root] = await chrome.bookmarks.getTree();
      const bar = root.children?.find((node) => node.children !== undefined);
      if (!bar) throw new Error('No bookmarks bar');
      await chrome.bookmarks.create({
        parentId: bar.id,
        title: 'E2E Icon Bar Folder',
      });
      await chrome.bookmarks.create({
        parentId: bar.id,
        title: 'E2E Icon Bar Link',
        url: 'https://icon-bar.e2e.invalid/',
      });
    });
    await setSettings(extensionWorker, { browserIconCache: true, faviconSize: 32 });
    await page.route('https://*.e2e.invalid/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Web page</h1>' }),
    );
    await page.goto(`https://web-bar-icons.e2e.invalid/?id=${extensionId}`);

    const bar = page.locator('[data-bookmark-scout-web-bar]');
    const spacer = page.locator('[data-bookmark-scout-web-bar-spacer]');
    const link = bar.locator('a', { hasText: 'E2E Icon Bar Link' });
    const browserIcon = link.locator('img[data-icon-source="browser"]');
    await expect(browserIcon).toHaveAttribute('width', '32');
    await expect(browserIcon).toHaveAttribute('src', /^data:image\//);
    // Web pages must not load `/_favicon/` through the extension.
    await expect(browserIcon).not.toHaveAttribute('src', /\/_favicon\//);
    await expect(spacer).toHaveCSS('height', '40px');
    await expect(
      bar.locator('button', { hasText: 'E2E Icon Bar Folder' }).locator('[data-icon-source="folder"]'),
    ).toBeVisible();

    await setSettings(extensionWorker, { showFavicons: false });
    await page.reload();
    await expect(link.locator('[data-icon-source]')).toHaveCount(0);
    await expect(
      bar.locator('button', { hasText: 'E2E Icon Bar Folder' }).locator('[data-icon-source="folder"]'),
    ).toBeVisible();
    await expect(spacer).toHaveCSS('height', '32px');
  });
});

test.describe('web bar appearance settings', () => {
  test('built-in icons, icons-only, width, ordering, hover mode, and menu columns follow settings', async ({
    extensionId,
    extensionWorker,
    page,
  }) => {
    await extensionWorker.evaluate(async () => {
      const [root] = await chrome.bookmarks.getTree();
      const bar = root.children?.find((node) => node.children !== undefined);
      if (!bar) throw new Error('No bookmarks bar');
      const folder = await chrome.bookmarks.create({
        parentId: bar.id,
        title: 'E2E Settings Folder',
      });
      await chrome.bookmarks.create({
        parentId: folder.id,
        title: 'E2E Settings Child',
        url: 'https://settings-child.e2e.invalid/',
      });
      await chrome.bookmarks.create({
        parentId: bar.id,
        title: 'E2E First Link',
        url: 'https://first.e2e.invalid/',
      });
      await chrome.bookmarks.create({
        parentId: bar.id,
        title: 'E2E Second Link',
        url: 'https://second.e2e.invalid/',
      });
    });
    await setSettings(extensionWorker, {
      webBarEnabled: true,
      webBarIconStyle: 'builtin',
      webBarItemMaxWidth: 100,
      webBarIconsOnly: true,
      webBarDisplayMode: 'hover',
      webBarNewestFirst: false,
      webBarMenuMultiColumn: false,
      webBarMenuColumnWidth: 300,
      webBarMenuMaxRows: 30,
      webBarHoverMenu: false,
    });
    await page.route('https://*.e2e.invalid/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Web page</h1>' }),
    );
    await page.goto(`https://web-bar-settings.e2e.invalid/?id=${extensionId}`);

    const bar = page.locator('[data-bookmark-scout-web-bar]');
    await expect(bar).toHaveClass(/icons-only/);
    await expect(bar).toHaveClass(/hover-mode/);
    const first = bar.locator('[data-slot="items"] > *').first();
    await expect(first).toContainText('E2E Settings Folder');
    await expect(first).toHaveCSS('max-width', '100px');
    const link = bar.locator('a', { hasText: 'E2E First Link' });
    await expect(link.locator('[data-icon-source="builtin"]')).toBeVisible();
    await expect(link.locator('.label')).toBeHidden();

    await first.click();
    const menu = bar.locator('[data-slot="menu"]');
    await expect(menu).toHaveClass(/single-column/);
    await expect(menu).toHaveCSS('column-width', 'auto');

    await setSettings(extensionWorker, { webBarEnabled: false });
    await page.reload();
    // The bar must never paint when disabled; waiting only for the final hidden state
    // would miss the async-settings flash that used to show a white strip first.
    await expect(bar).toBeHidden();
    await expect(page.evaluate(() => {
      const host = document.querySelector('[data-bookmark-scout-web-bar]');
      return host instanceof HTMLElement ? getComputedStyle(host).display : '';
    })).resolves.toBe('none');
  });

  test('hover menu opens from the left edge and closes after moving away', async ({
    extensionId,
    extensionWorker,
    page,
  }) => {
    await extensionWorker.evaluate(async () => {
      const [root] = await chrome.bookmarks.getTree();
      const bar = root.children?.find((node) => node.children !== undefined);
      if (!bar) throw new Error('No bookmarks bar');
      await chrome.bookmarks.create({
        parentId: bar.id,
        title: 'E2E Hover Link',
        url: 'https://hover.e2e.invalid/',
      });
    });
    await setSettings(extensionWorker, {
      webBarHoverMenu: true,
      webBarHoverEdgePx: 10,
      webBarHoverOpenDelayMs: 50,
      webBarHoverCloseDistancePx: 100,
    });
    await page.route('https://*.e2e.invalid/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Web page</h1>' }),
    );
    await page.goto(`https://web-bar-hover.e2e.invalid/?id=${extensionId}`);

    const bar = page.locator('[data-bookmark-scout-web-bar]');
    const menu = bar.locator('[data-slot="menu"]');
    await page.mouse.move(4, 200);
    await expect(menu).toBeVisible();
    await expect(menu).toContainText('E2E Hover Link');
    await page.mouse.move(300, 200);
    await expect(menu).toBeHidden();
  });

  test('middle-clicking a folder opens its bookmarks in new tabs', async ({
    extensionId,
    extensionWorker,
    page,
  }) => {
    await extensionWorker.evaluate(async () => {
      const [root] = await chrome.bookmarks.getTree();
      const bar = root.children?.find((node) => node.children !== undefined);
      if (!bar) throw new Error('No bookmarks bar');
      const folder = await chrome.bookmarks.create({
        parentId: bar.id,
        title: 'E2E Middle Folder',
      });
      await chrome.bookmarks.create({
        parentId: folder.id,
        title: 'E2E Middle Link',
        url: 'https://middle.e2e.invalid/',
      });
    });
    await page.route('https://*.e2e.invalid/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Web page</h1>' }),
    );
    await page.goto(`https://web-bar-middle.e2e.invalid/?id=${extensionId}`);

    const folder = page
      .locator('[data-bookmark-scout-web-bar] button', { hasText: 'E2E Middle Folder' })
      .first();
    const popupPromise = page.waitForEvent('popup');
    await folder.dispatchEvent('auxclick', { button: 1 });
    const popup = await popupPromise;
    await expect(popup).toHaveURL('https://middle.e2e.invalid/');
    await popup.close();
  });
});
