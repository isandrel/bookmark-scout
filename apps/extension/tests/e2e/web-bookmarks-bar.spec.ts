/**
 * The fixed bookmarks bar injected into web pages: it sits at the top of ordinary pages, reads the
 * browser's bookmarks bar in the background, opens links, and drops the page below it.
 */
import { expect, test } from './fixtures';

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
