/**
 * Bookmark Bar in Web Pages: off by default, with nothing registered for web pages and website
 * access asked for only when it is turned on; then the bar shows in every web page, opens folders
 * and bookmarks with real clicks and keys, makes room for itself without covering the page's own
 * bars, and stays out of the sites the user lists.
 */
import type { Page } from '@playwright/test';
import { expect, test, toastRegion } from './fixtures';
import {
  barLabels,
  barPoint,
  clickBar,
  hoverBar,
  menuLabels,
  readPageBar,
  registeredScripts,
  routeSites,
} from './page-bar-helpers';
import { readSettings, STORAGE_ITEMS, setSettings, writeStored } from './storage';
import { seedFolder } from './tool-helpers';

const PAGE = 'https://news.e2e.invalid/';
const SHOP = 'https://shop.e2e.invalid/';
const MAPS = 'https://maps.e2e.invalid/';
const DOCS = 'https://docs.e2e.invalid/';
const BAR_PX = 32;
/** One pixel, as Refresh Site Icons stores an icon. */
const ICON =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const ITEMS = [
  { title: 'Shop', url: SHOP },
  {
    title: 'Work',
    children: [
      { title: 'Docs', url: DOCS },
      { title: 'Deeper', children: [{ title: 'Maps', url: MAPS }] },
    ],
  },
  { title: 'Empty folder', children: [] },
];

const top = (page: Page, selector: string) =>
  page.locator(selector).evaluate((element) => Math.round(element.getBoundingClientRect().top));

test('the bookmark bar in web pages is off by default and stays off without website access', async ({
  context,
  extensionId,
  extensionWorker,
  page,
}) => {
  await routeSites(context);
  const site = await context.newPage();
  await site.goto(PAGE);
  expect(await registeredScripts(extensionWorker)).toEqual([]);
  expect(await readPageBar(site)).toBeNull();

  await page.addInitScript(() => {
    Object.defineProperty(chrome.permissions, 'request', {
      configurable: true,
      value: () => Promise.resolve(false),
    });
  });
  await page.goto(`chrome-extension://${extensionId}/options.html?category=appearance`);
  await page.bringToFront();
  const toggle = page.getByRole('switch', { name: 'Show a Bookmark Bar in Web Pages' });
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('[data-setting="pageBarPosition"]')).toHaveCount(0);
  await toggle.click();
  const explanation = page.getByRole('dialog', { name: 'Allow a bookmark bar in web pages' });
  await expect(explanation).toContainText('sends nothing anywhere');
  await explanation.getByRole('button', { name: 'Allow access' }).click();
  await expect(
    toastRegion(page).getByText(
      'The bookmark bar in web pages stays off. Turning it on asks your browser for access to all websites.',
      { exact: true },
    ),
  ).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  expect((await readSettings(extensionWorker)).pageBarEnabled).not.toBe(true);
  expect(await registeredScripts(extensionWorker)).toEqual([]);
  expect(await readPageBar(site)).toBeNull();
});

test.describe('with website access', () => {
  test.use({ grantWebHostAccess: true, viewport: { width: 1000, height: 700 } });

  test('turning it on in Options shows the bar in open and new pages, and turning it off removes it', async ({
    context,
    extensionId,
    extensionWorker,
    page,
  }) => {
    await seedFolder(extensionWorker, 'E2E Bar', ITEMS);
    await routeSites(context);
    const site = await context.newPage();
    await site.goto(PAGE);
    // Website access alone, given for another tool, shows no bar.
    expect(await registeredScripts(extensionWorker)).toEqual([]);

    await page.goto(`chrome-extension://${extensionId}/options.html?category=appearance`);
    await page.bringToFront();
    const toggle = page.getByRole('switch', { name: 'Show a Bookmark Bar in Web Pages' });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('[data-setting="pageBarPosition"]').first()).toBeVisible();
    // The browser's own bookmarks bar, in the page that was open and in one opened later.
    await site.bringToFront();
    await expect.poll(() => barLabels(site)).toContain('E2E Bar');
    const later = await context.newPage();
    await later.goto(SHOP);
    await expect.poll(() => barLabels(later)).toContain('E2E Bar');
    // The extension's own pages have none.
    expect(await readPageBar(page)).toBeNull();

    await page.bringToFront();
    await toggle.click();
    await expect.poll(() => registeredScripts(extensionWorker)).toEqual([]);
    for (const open of [later, site]) {
      await open.bringToFront();
      await expect.poll(() => readPageBar(open)).toBeNull();
      // The room it took is given back, with nothing left on the page.
      expect(await open.locator('html').getAttribute('style')).toBeNull();
    }
  });

  test('folders open their menus, and bookmarks open where Open Bar Bookmarks In says', async ({
    context,
    extensionWorker,
    page,
  }) => {
    const { folderId } = await seedFolder(extensionWorker, 'E2E Bar', ITEMS);
    await routeSites(context);
    await setSettings(extensionWorker, { pageBarEnabled: true, pageBarFolderId: folderId });
    await page.goto(PAGE);
    await expect.poll(() => barLabels(page)).toEqual(['Shop', 'Work', 'Empty folder']);

    await clickBar(page, 'Work');
    await expect.poll(() => menuLabels(page)).toEqual([['Docs', 'Deeper']]);
    await hoverBar(page, 'Deeper');
    await expect.poll(() => menuLabels(page)).toEqual([['Docs', 'Deeper'], ['Maps']]);
    // With a menu open, moving along the bar opens the next folder.
    await hoverBar(page, 'Empty folder');
    await expect
      .poll(async () => (await readPageBar(page))?.menus.map((menu) => menu.text))
      .toEqual(['No bookmarks here']);
    await page.keyboard.press('Escape');
    await expect.poll(() => menuLabels(page)).toEqual([]);
    // A click in the page closes a menu too.
    await clickBar(page, 'Work');
    await expect.poll(() => menuLabels(page)).toHaveLength(1);
    await page.mouse.click(700, 500);
    await expect.poll(() => menuLabels(page)).toEqual([]);

    // In the same tab by default, as the browser's bar does.
    await clickBar(page, 'Shop');
    await page.waitForURL(SHOP);
    await expect.poll(() => barLabels(page)).toContain('Work');

    // The site is not told which page the visit came from.
    expect(await page.evaluate(() => document.referrer)).toBe('');

    // The middle button opens a tab behind this one, next to it, whatever the setting says.
    const next = await context.newPage();
    await next.goto(MAPS);
    await page.bringToFront();
    const tabs = () =>
      extensionWorker.evaluate(async () =>
        (await chrome.tabs.query({ currentWindow: true })).map(
          ({ url, pendingUrl, active }) => `${pendingUrl || url}${active ? ' (active)' : ''}`,
        ),
      );
    await clickBar(page, 'Shop', { button: 'middle' });
    await expect
      .poll(async () => (await tabs()).slice(-3))
      .toEqual([`${SHOP} (active)`, SHOP, MAPS]);

    await setSettings(extensionWorker, { pageBarOpenTarget: 'new_tab' });
    await clickBar(page, 'Work');
    await clickBar(page, 'Docs');
    await expect
      .poll(async () => (await tabs()).slice(-4))
      .toEqual([SHOP, `${DOCS} (active)`, SHOP, MAPS]);
  });

  test('what does not fit is in the overflow menu, and Bar Buttons and Button Width change what fits', async ({
    context,
    extensionWorker,
    page,
  }) => {
    const titles = Array.from(
      { length: 20 },
      (_, index) => `A bookmark with a long title ${index}`,
    );
    const { folderId } = await seedFolder(
      extensionWorker,
      'E2E Bar',
      titles.map((title, index) => ({ title, url: `https://site${index}.e2e.invalid/` })),
    );
    await routeSites(context);
    await setSettings(extensionWorker, { pageBarEnabled: true, pageBarFolderId: folderId });
    await page.goto(PAGE);
    await expect.poll(async () => (await barLabels(page))?.length ?? 0).toBeGreaterThan(2);
    const first = await readPageBar(page);
    const shown = first?.items.length ?? 0;
    expect(shown).toBeLessThan(titles.length);
    for (const item of first?.items ?? []) {
      expect(item.box.width).toBeLessThanOrEqual(160);
      expect(item.box.x + item.box.width).toBeLessThanOrEqual(1000);
    }
    await clickBar(page, 'More bookmarks');
    await expect.poll(() => menuLabels(page)).toEqual([titles.slice(shown)]);
    await page.keyboard.press('Escape');

    await setSettings(extensionWorker, { pageBarItemWidth: 80 });
    await expect.poll(async () => (await barLabels(page))?.length ?? 0).toBeGreaterThan(shown);
    // A narrower window fits fewer.
    const wide = (await barLabels(page))?.length ?? 0;
    await page.setViewportSize({ width: 500, height: 700 });
    await expect.poll(async () => (await barLabels(page))?.length ?? 0).toBeLessThan(wide);
    await page.setViewportSize({ width: 1000, height: 700 });

    // Icon only: a bookmark with a saved icon loses its title, one without an icon keeps it.
    await writeStored(extensionWorker, STORAGE_ITEMS.siteIcons, {
      'https://site0.e2e.invalid': { icon: ICON, fetchedAt: Date.now() },
    });
    await setSettings(extensionWorker, { pageBarButtonStyle: 'icon' });
    await expect
      .poll(async () => (await readPageBar(page))?.items.slice(0, 2).map((item) => item.text))
      .toEqual(['', titles[1]]);
    expect((await barLabels(page))?.[0]).toBe(titles[0]);
  });

  test("Always moves the page and its own fixed bars out of the bar's way, and On hover moves nothing", async ({
    context,
    extensionWorker,
    page,
  }) => {
    const { folderId } = await seedFolder(extensionWorker, 'E2E Bar', ITEMS);
    await routeSites(context, {
      '/fixed': {
        body:
          '<style>body{margin:0}#head{position:fixed;top:0;left:0;right:0;height:50px;background:#246}' +
          'main{padding-top:50px}#side{position:sticky;top:50px;height:40px;background:#fc8}' +
          '#tail{height:3000px}</style>' +
          '<div id="head"></div><main><h1>Fixed</h1><div id="side"></div><div id="tail"></div></main>',
      },
      '/buttons': {
        body:
          '<style>button{position:fixed;top:4px;width:32px;height:32px}</style>' +
          '<button id="menu" style="left:40px"></button><button id="close" style="right:4px"></button>',
      },
      '/app': {
        body:
          '<style>html,body{height:100%;margin:0}#app{height:100vh;display:flex;flex-direction:column}' +
          '#log{flex:1}#send{height:40px}</style><div id="app"><div id="log"></div><div id="send"></div></div>',
      },
    });
    await page.goto(`${PAGE}fixed`);
    const before = { head: await top(page, '#head'), title: await top(page, 'h1') };
    expect(before.head).toBe(0);

    await setSettings(extensionWorker, { pageBarEnabled: true, pageBarFolderId: folderId });
    await expect.poll(() => top(page, '#head')).toBe(BAR_PX);
    expect(await top(page, 'h1')).toBe(before.title + BAR_PX);
    expect((await readPageBar(page))?.box).toMatchObject({ x: 0, y: 0, height: BAR_PX });
    // Scrolled, the sticky part stays right under the header, as without the bar.
    await page.mouse.move(500, 400);
    await page.mouse.wheel(0, 1000);
    await expect.poll(() => top(page, '#side')).toBe(BAR_PX + 50);
    expect(await top(page, '#head')).toBe(BAR_PX);

    // Small buttons of the page's own, in a corner or between other things, move as well.
    await page.goto(`${PAGE}buttons`);
    await expect.poll(() => top(page, '#menu')).toBe(BAR_PX + 4);
    expect(await top(page, '#close')).toBe(BAR_PX + 4);

    // A header moved while the page loads, and then put inside a fixed part of the page, as on
    // YouTube, moves once.
    await page.goto(`${PAGE}fixed`);
    await expect.poll(() => top(page, '#head')).toBe(BAR_PX);
    await page.evaluate(() => {
      const box = document.createElement('div');
      box.id = 'box';
      box.style.cssText = 'position:fixed;top:0;left:0;right:0';
      const head = document.querySelector<HTMLElement>('#head');
      if (!head) throw new Error('The page has no header.');
      head.style.position = 'static';
      document.body.append(box);
      box.append(head);
    });
    await expect.poll(() => top(page, '#box')).toBe(BAR_PX);
    await expect.poll(() => top(page, '#head')).toBe(BAR_PX);

    // An app as high as the window still ends at its bottom, with nothing to scroll.
    await page.goto(`${PAGE}app`);
    await expect.poll(() => top(page, '#log')).toBe(BAR_PX);
    expect(await top(page, '#send')).toBe(700 - 40);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(700);

    // At the bottom, everything mirrors.
    await setSettings(extensionWorker, { pageBarPosition: 'bottom' });
    await expect.poll(() => top(page, '#log')).toBe(0);
    await expect.poll(() => top(page, '#send')).toBe(700 - 40 - BAR_PX);
    expect((await readPageBar(page))?.box.y).toBe(700 - BAR_PX);

    // On hover: the page is as without the bar, which slides in at the edge and out again.
    await setSettings(extensionWorker, { pageBarPosition: 'top', pageBarDisplay: 'hover' });
    await page.goto(`${PAGE}fixed`);
    await expect.poll(async () => (await readPageBar(page))?.isShown).toBe(false);
    expect(await top(page, '#head')).toBe(0);
    expect(await top(page, 'h1')).toBe(before.title);
    await page.mouse.move(500, 20);
    await page.mouse.move(500, 2);
    await expect.poll(() => barLabels(page)).toContain('Work');
    expect(await top(page, '#head')).toBe(0);
    // It stays while a menu of it is open, wherever the pointer goes.
    await clickBar(page, 'Work');
    await expect.poll(() => menuLabels(page)).toHaveLength(1);
    await page.mouse.move(500, 400);
    await page.waitForTimeout(800);
    expect((await readPageBar(page))?.isShown).toBe(true);
    await page.keyboard.press('Escape');
    await page.mouse.move(500, 420);
    await expect.poll(async () => (await readPageBar(page))?.isShown).toBe(false);
  });

  test('Hide on this site adds the site to Never Show on These Sites, and nothing is left there', async ({
    context,
    extensionId,
    extensionWorker,
    page,
  }) => {
    const { folderId } = await seedFolder(extensionWorker, 'E2E Bar', ITEMS);
    await routeSites(context);
    await setSettings(extensionWorker, { pageBarEnabled: true, pageBarFolderId: folderId });
    await page.goto(PAGE);
    await expect.poll(() => barLabels(page)).toContain('Shop');
    await clickBar(page, 'Bookmark bar options');
    await expect
      .poll(() => menuLabels(page))
      .toEqual([['Hide on this site', 'Bookmark bar settings']]);
    await clickBar(page, 'Hide on this site');
    await expect.poll(() => readPageBar(page)).toBeNull();
    expect((await readSettings(extensionWorker)).pageBarNeverSites).toEqual(['news.e2e.invalid']);
    await page.reload();
    await page.goto(SHOP);
    await expect.poll(() => barLabels(page)).toContain('Shop');
    await page.goto(PAGE);
    await page.waitForTimeout(500);
    expect(await readPageBar(page)).toBeNull();

    // Its settings open from the bar, where taking the site off the list brings the bar back.
    await page.goto(SHOP);
    await expect.poll(() => barLabels(page)).toContain('Shop');
    const settings = context.waitForEvent('page');
    await clickBar(page, 'Bookmark bar options');
    await clickBar(page, 'Bookmark bar settings');
    const options = await settings;
    expect(options.url()).toBe(
      `chrome-extension://${extensionId}/options.html?category=appearance`,
    );
    const list = options.locator('[data-setting="pageBarNeverSites"]').first();
    await expect(list).toContainText('news.e2e.invalid');
    await list.getByRole('button', { name: /news\.e2e\.invalid/ }).click();
    await expect
      .poll(async () => (await readSettings(extensionWorker)).pageBarNeverSites ?? [])
      .toEqual([]);
    await page.bringToFront();
    await page.goto(PAGE);
    await expect.poll(() => barLabels(page)).toContain('Shop');
  });

  test('the bar follows bookmark changes and works from the keyboard', async ({
    context,
    extensionWorker,
    page,
  }) => {
    const { folderId, ids } = await seedFolder(extensionWorker, 'E2E Bar', ITEMS);
    await routeSites(context, { '/form': { body: '<button id="last">Last</button>' } });
    await setSettings(extensionWorker, { pageBarEnabled: true, pageBarFolderId: folderId });
    await page.goto(`${PAGE}form`);
    await expect.poll(() => barLabels(page)).toEqual(['Shop', 'Work', 'Empty folder']);
    await extensionWorker.evaluate(
      async ({ shop, bar }) => {
        await chrome.bookmarks.update(shop, { title: 'Store' });
        await chrome.bookmarks.create({
          parentId: bar,
          title: 'Added',
          url: 'https://a.e2e.invalid/',
        });
      },
      { shop: ids.Shop as string, bar: folderId },
    );
    await expect.poll(() => barLabels(page)).toEqual(['Store', 'Work', 'Empty folder', 'Added']);

    const focused = async () => (await readPageBar(page))?.focused;
    await page.locator('#last').focus();
    await page.keyboard.press('Tab');
    await expect.poll(focused).toBe('Store');
    await page.keyboard.press('ArrowRight');
    await expect.poll(focused).toBe('Work');
    await page.keyboard.press('Enter');
    await expect.poll(focused).toBe('Docs');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect.poll(focused).toBe('Maps');
    await page.keyboard.press('ArrowLeft');
    await expect.poll(focused).toBe('Deeper');
    await page.keyboard.press('Escape');
    await expect.poll(focused).toBe('Work');
    await page.keyboard.press('End');
    await expect.poll(focused).toBe('Bookmark bar options');
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    await page.waitForURL(SHOP);
  });

  test('pages with a strict policy and styles of their own get the same bar, and cannot read or press it', async ({
    context,
    extensionWorker,
    page,
  }) => {
    const { folderId } = await seedFolder(extensionWorker, 'E2E Bar', ITEMS);
    await routeSites(context, {
      '/strict': {
        headers: { 'content-security-policy': "default-src 'none'" },
        body: '<h1>Strict</h1>',
      },
      '/styled': {
        body:
          '<style>html{zoom:2;filter:invert(1)}body{transform:translateX(0)}' +
          'div{display:none!important;opacity:0!important}a{font-size:40px!important}</style><h1>Styled</h1>',
      },
    });
    await setSettings(extensionWorker, { pageBarEnabled: true, pageBarFolderId: folderId });
    await page.goto(`${PAGE}strict`);
    await expect.poll(() => barLabels(page)).toEqual(['Shop', 'Work', 'Empty folder']);
    const plain = await readPageBar(page);
    await page.goto(`${PAGE}styled`);
    await expect.poll(() => barLabels(page)).toEqual(['Shop', 'Work', 'Empty folder']);
    const styled = await readPageBar(page);
    expect(styled?.box).toEqual(plain?.box);
    expect(styled?.items.map((item) => item.box)).toEqual(plain?.items.map((item) => item.box));

    // The page finds the element, but nothing in it, and a click it makes up does nothing.
    const { x, y } = await barPoint(page, 'Shop');
    const seen = await page.evaluate(
      (point) => {
        const host = document.querySelector('[data-bookmark-scout="page-bar"]') as HTMLElement;
        host.click();
        document
          .elementFromPoint(point.x, point.y)
          ?.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
        return { root: host.shadowRoot, text: host.textContent, html: host.innerHTML };
      },
      { x, y },
    );
    expect(seen).toEqual({ root: null, text: '', html: '' });
    // A page that throws it out gets it back.
    await page.evaluate(() => document.querySelector('[data-bookmark-scout]')?.remove());
    await expect.poll(() => barLabels(page)).toEqual(['Shop', 'Work', 'Empty folder']);
    expect(page.url()).toBe(`${PAGE}styled`);
  });

  test('a full-screen element has the screen to itself', async ({
    context,
    extensionWorker,
    page,
  }) => {
    const { folderId } = await seedFolder(extensionWorker, 'E2E Bar', ITEMS);
    await routeSites(context, {
      '/video': {
        body:
          '<button onclick="document.querySelector(\'#video\').requestFullscreen()">Full screen</button>' +
          '<div id="video">Video</div>',
      },
    });
    await setSettings(extensionWorker, { pageBarEnabled: true, pageBarFolderId: folderId });
    await page.goto(`${PAGE}video`);
    await expect.poll(() => barLabels(page)).toContain('Shop');
    await page.getByRole('button', { name: 'Full screen' }).click();
    await expect.poll(async () => (await readPageBar(page))?.isShown).toBe(false);
    await page.evaluate(() => document.exitFullscreen());
    await expect.poll(() => barLabels(page)).toContain('Shop');
  });
});
