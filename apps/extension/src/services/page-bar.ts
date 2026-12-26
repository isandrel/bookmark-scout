/**
 * Bookmark Bar in Web Pages: the bookmarks bar, or a folder the user chose, drawn inside the web
 * pages the user opens, for browsers and windows that hide their own bar.
 *
 * Off by default. While it is on and the browser granted website access (`pageBar` in
 * `lib/permission-catalog.ts`), the background registers one script for web pages
 * (`entrypoints/page-bar/`), except those on Never Show on These Sites; turning it off, or taking
 * the access back, unregisters it, and the bars in open pages go away. The script only draws:
 * what is in the bar, and opening it, are asked for here, and only what is inside the shown folder
 * is answered for, so a page's process never holds more bookmarks than the bar shows.
 *
 * Nothing about the pages is read, kept, or sent; "Hide on this site" stores the site's name with
 * the settings on this device.
 */
import { z } from 'zod';
import { boundedNumber } from '@/lib/config/bounded';
import {
  PAGE_BAR_MESSAGE,
  PAGE_BAR_OPEN_WHERE,
  type PageBarFolder,
  type PageBarItem,
  type PageBarOpenWhere,
  type PageBarView,
} from '@/lib/page-bar-protocol';

const pageBarConfig = readConfig(
  'ui/page-bar',
  z.strictObject({
    height_px: boundedNumber({ integer: true }),
    reveal_edge_px: boundedNumber({ integer: true }),
    reveal_delay_ms: boundedNumber({ integer: true }),
    hide_delay_ms: boundedNumber({ integer: true }),
    submenu_delay_ms: boundedNumber({ integer: true }),
    menu_max_width_px: boundedNumber({ integer: true }),
    max_items: boundedNumber({ integer: true }),
    changed_delay_ms: boundedNumber({ integer: true }),
    scan_interval_ms: boundedNumber({ integer: true }),
    reattach_limit: boundedNumber({ integer: true }),
  }),
);

/** Bookmarks and folders of one folder a page gets (`max_items`). */
export const PAGE_BAR_MAX_ITEMS = pageBarConfig.max_items;

const PAGE_BAR_SCRIPT_ID = 'page-bar';
const PAGE_BAR_SCRIPT_FILE = 'page-bar.js';
const PAGE_BAR_SETTINGS_PATH = '/options.html?category=appearance';

const idSchema = z.string().min(1).max(INPUT_LIMITS.chars.folder_id);

const requestSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal(PAGE_BAR_MESSAGE.get) }),
  z.strictObject({ type: z.literal(PAGE_BAR_MESSAGE.children), folderId: idSchema }),
  z.strictObject({
    type: z.literal(PAGE_BAR_MESSAGE.open),
    id: idSchema,
    where: z.enum(PAGE_BAR_OPEN_WHERE),
  }),
  z.strictObject({ type: z.literal(PAGE_BAR_MESSAGE.showFolder), folderId: idSchema }),
  z.strictObject({ type: z.literal(PAGE_BAR_MESSAGE.hideSite) }),
  z.strictObject({ type: z.literal(PAGE_BAR_MESSAGE.openSettings) }),
]);

type PageBarTab = Browser.tabs.Tab & { id: number; url: string };

/** Settings while the bar is on and allowed; null while it is off. */
async function readPageBarSettings(): Promise<Settings | null> {
  const settings = await getSettings();
  return settings.pageBarEnabled && (await hasPermission('pageBar')) ? settings : null;
}

/** The folder the bar shows: the chosen one while it exists, else the bookmarks bar. */
export async function getPageBarFolderId(
  settings: Pick<Settings, 'pageBarFolderId'>,
): Promise<string | undefined> {
  const { pageBarFolderId } = settings;
  if (pageBarFolderId) {
    const chosen = await getBookmark(pageBarFolderId).catch(() => undefined);
    if (chosen && bookmarkNodeKind(chosen) === 'folder') return chosen.id;
  }
  return getBookmarksBarId();
}

/** Whether `id` is the shown folder or somewhere inside it. */
async function isInFolder(id: string, rootId: string): Promise<boolean> {
  if (id === rootId) return true;
  const node = await getBookmark(id).catch(() => undefined);
  if (!node) return false;
  return (await getBookmarkPathFolders(node.parentId)).some((folder) => folder.id === rootId);
}

/** A bookmark's icon as an address a page can show without asking the site for it. */
type IconReader = (url: string) => Promise<string | undefined>;

/**
 * Icons as everywhere in the extension (`getSiteIconUrl`): saved by Refresh Site Icons, else from
 * the browser's icon cache where the user allowed it, which only the extension can read, so its
 * picture is passed on whole. None while Show Favicons is off.
 */
async function createIconReader(settings: Settings): Promise<IconReader> {
  if (!settings.showFavicons) return async () => undefined;
  const cache = await getSiteIconCache();
  const useBrowserCache = settings.browserIconCache && (await hasPermission('browserIcons'));
  return async (url) => {
    const saved = cache[getSiteIconOrigin(url) ?? '']?.icon;
    if (saved || !useBrowserCache) return saved;
    try {
      const picture = await (await fetch(getFaviconUrl(url))).blob();
      return toDataUrl(new Uint8Array(await picture.arrayBuffer()), picture.type);
    } catch {
      return undefined;
    }
  };
}

/** What is in a folder, as the bar shows it; addresses the extension never opens are left out. */
export async function readPageBarFolder(
  folderId: string,
  readIcon: IconReader,
): Promise<PageBarFolder> {
  const shown = (await getBookmarkChildren(folderId)).filter(
    (node) => bookmarkNodeKind(node) !== 'bookmark' || isOpenableBookmarkUrl(node.url),
  );
  const items = await Promise.all(
    shown.slice(0, PAGE_BAR_MAX_ITEMS).map(async (node): Promise<PageBarItem> => {
      const kind = bookmarkNodeKind(node);
      if (kind === SEPARATOR_TYPE) return { kind };
      const { id, title, url } = node;
      if (kind === 'folder' || !url) {
        return { kind: 'folder', id, title: getBookmarkDisplayTitle(title) };
      }
      const icon = await readIcon(url);
      return { kind: 'bookmark', id, title: title.trim() || url, url, ...(icon ? { icon } : {}) };
    }),
  );
  return { id: folderId, items, hasMore: shown.length > items.length };
}

/** Everything the page needs to draw the bar, in the language `t()` shows. */
export function buildPageBarView(settings: Settings, folder: PageBarFolder): PageBarView {
  const lang = toLanguageTag(resolveAppLocale(settings.language));
  return {
    theme: settings.theme,
    lang,
    dir: languageDirection(lang),
    display: settings.pageBarDisplay,
    position: settings.pageBarPosition,
    buttonStyle: settings.pageBarButtonStyle,
    itemWidthPx: settings.pageBarItemWidth,
    folder,
    labels: {
      bar: t('pageBar_label'),
      overflow: t('pageBar_overflow'),
      menu: t('pageBar_menu'),
      hideSite: t('pageBar_hideSite'),
      settings: t('pageBar_settings'),
      empty: t('pageBar_empty'),
      showAll: t('pageBar_showAll'),
    },
    heightPx: pageBarConfig.height_px,
    revealEdgePx: pageBarConfig.reveal_edge_px,
    revealDelayMs: pageBarConfig.reveal_delay_ms,
    hideDelayMs: pageBarConfig.hide_delay_ms,
    submenuDelayMs: pageBarConfig.submenu_delay_ms,
    menuMaxWidthPx: pageBarConfig.menu_max_width_px,
    scanIntervalMs: pageBarConfig.scan_interval_ms,
    reattachLimit: pageBarConfig.reattach_limit,
  };
}

/** Where Open Bookmarks In and the keys held say a bookmark opens. */
export function pageBarOpenTarget(
  where: PageBarOpenWhere,
  setting: LinkOpenTarget,
): LinkOpenTarget | 'window' {
  return where === 'setting' ? setting : where;
}

/** Folders already read since the last change, so opening pages does not read them each time. */
let folderCache = new Map<string, Promise<PageBarFolder>>();

function readFolder(folderId: string, settings: Settings): Promise<PageBarFolder> {
  const known = folderCache.get(folderId);
  if (known) return known;
  const reading = createIconReader(settings).then((readIcon) =>
    readPageBarFolder(folderId, readIcon),
  );
  folderCache.set(folderId, reading);
  // A folder deleted meanwhile is asked for again rather than remembered as failed.
  reading.catch(() => folderCache.delete(folderId));
  return reading;
}

/** The answer to a page's message; null where the page shows no bar, or may not ask for it. */
async function answer(raw: unknown, tab: PageBarTab): Promise<unknown> {
  const request = requestSchema.parse(raw);
  const settings = await readPageBarSettings();
  if (!settings || isUrlOnSites(tab.url, settings.pageBarNeverSites)) return null;
  await whenLanguageReady();
  switch (request.type) {
    case PAGE_BAR_MESSAGE.hideSite: {
      const site = toSiteName(tab.url);
      if (site) await hideOnSite(site);
      return null;
    }
    case PAGE_BAR_MESSAGE.openSettings:
      await browser.tabs.create({ url: browser.runtime.getURL(PAGE_BAR_SETTINGS_PATH) });
      return null;
    default:
  }
  const rootId = await getPageBarFolderId(settings);
  if (!rootId) return null;
  if (request.type === PAGE_BAR_MESSAGE.get) {
    // A sign-in or payment window has no bars of the browser's either.
    const shownIn = await browser.windows.get(tab.windowId).catch(() => undefined);
    if (shownIn?.type !== 'normal') return null;
    return buildPageBarView(settings, await readFolder(rootId, settings));
  }
  const id = request.type === PAGE_BAR_MESSAGE.open ? request.id : request.folderId;
  if (!(await isInFolder(id, rootId))) return null;
  if (request.type === PAGE_BAR_MESSAGE.children) return readFolder(id, settings);
  if (request.type === PAGE_BAR_MESSAGE.showFolder) {
    await openBookmarkManager(id);
    return null;
  }
  const { url } = await getBookmark(id);
  if (!isOpenableBookmarkUrl(url)) return null;
  const target = pageBarOpenTarget(request.where, settings.pageBarOpenTarget);
  if (target === 'window') await browser.windows.create({ url, incognito: tab.incognito });
  else await openUrl(url, target, tab);
  return null;
}

/** Adds a site to Never Show on These Sites; with the list full, the settings open instead. */
async function hideOnSite(site: string): Promise<void> {
  const { pageBarNeverSites } = await getSettings();
  const result = settingsSchema.shape.pageBarNeverSites.safeParse([...pageBarNeverSites, site]);
  if (result.success) await saveSettings({ pageBarNeverSites: result.data });
  else await browser.tabs.create({ url: browser.runtime.getURL(PAGE_BAR_SETTINGS_PATH) });
}

/** Open web pages the script can run in: loaded ones, not of the browser or the extension. */
async function openWebTabs(): Promise<PageBarTab[]> {
  const tabs = await browser.tabs.query({ url: [...WEB_ORIGINS] });
  return tabs.filter(
    (tab): tab is PageBarTab => tab.id !== undefined && Boolean(tab.url) && !tab.discarded,
  );
}

/** Tells the open pages their bar may have changed; those without the script do not answer. */
async function tellPages(): Promise<void> {
  // Without website access, no address is known, so every tab is told.
  for (const { id } of await browser.tabs.query({})) {
    if (id === undefined) continue;
    void browser.tabs.sendMessage(id, { type: PAGE_BAR_MESSAGE.changed }).catch(() => undefined);
  }
}

/**
 * Registers the script for web pages while the bar is on, and not for the user's sites that never
 * get it; unregisters it otherwise. A newly registered script also runs in the pages already open.
 * Resolves whether the bar is on.
 */
export async function syncPageBarScript(): Promise<boolean> {
  const settings = await readPageBarSettings();
  const [registered] = await browser.scripting.getRegisteredContentScripts({
    ids: [PAGE_BAR_SCRIPT_ID],
  });
  if (!settings) {
    if (registered) await browser.scripting.unregisterContentScripts({ ids: [PAGE_BAR_SCRIPT_ID] });
    return false;
  }
  const excludeMatches = getSiteOrigins(settings.pageBarNeverSites);
  const isSame =
    registered &&
    [...(registered.excludeMatches ?? [])].sort().join() === [...excludeMatches].sort().join();
  if (isSame) return true;
  // Registered anew rather than updated: an update cannot empty the list in every browser.
  if (registered) await browser.scripting.unregisterContentScripts({ ids: [PAGE_BAR_SCRIPT_ID] });
  await browser.scripting.registerContentScripts([
    {
      id: PAGE_BAR_SCRIPT_ID,
      js: [PAGE_BAR_SCRIPT_FILE],
      matches: [...WEB_ORIGINS],
      ...(excludeMatches.length > 0 ? { excludeMatches } : {}),
      runAt: 'document_start',
    },
  ]);
  // The script runs once per page, so one that has it already is not changed by this.
  for (const tab of await openWebTabs()) {
    if (isUrlOnSites(tab.url, settings.pageBarNeverSites)) continue;
    void browser.scripting
      .executeScript({ target: { tabId: tab.id }, files: [`/${PAGE_BAR_SCRIPT_FILE}`] })
      // A page the browser keeps extensions out of, such as its store.
      .catch(() => undefined);
  }
  return true;
}

/**
 * Called once from the background. The browser forgets registered scripts when the extension is
 * updated, so each start of the worker checks. The bookmark listeners are there only while the
 * bar is on, so changing bookmarks does not wake the background for nothing.
 */
export function registerPageBar(): void {
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!isPlainObject(message) || !isPageBarRequest(message.type)) return undefined;
    const tab = pageTab(sender);
    if (!tab) {
      sendResponse(null);
      return undefined;
    }
    answer(message, tab)
      .catch((error) => {
        console.error('[PageBar] Could not answer a page:', error);
        return null;
      })
      .then(sendResponse);
    return true;
  });

  // Until the settings are read, a change may be one the open bars have to show.
  let isOn = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onBookmarks = () => {
    folderCache = new Map();
    if (!isOn) return;
    clearTimeout(timer);
    timer = setTimeout(() => void tellPages(), pageBarConfig.changed_delay_ms);
  };
  const { onCreated, onRemoved, onChanged, onMoved } = browser.bookmarks;
  // Firefox does not report a folder sorted at once as reordered.
  const events = [onCreated, onRemoved, onChanged, onMoved, browser.bookmarks.onChildrenReordered];
  const listen = () => {
    for (const event of events as { addListener: Listen; removeListener: Listen }[]) {
      if (!event) continue;
      if (isOn) event.addListener(onBookmarks);
      else event.removeListener(onBookmarks);
    }
  };
  // Added at once, so the change that woke the worker is not missed; `follow` removes them again.
  listen();

  // One at a time, in order: two at once could both find no script and register it twice.
  let last: Promise<unknown> = Promise.resolve();
  const follow = (tell: boolean) => {
    last = last
      .then(async () => {
        folderCache = new Map();
        isOn = await syncPageBarScript();
        listen();
        if (tell) await tellPages();
      })
      .catch((error) => console.error('[PageBar] Could not set up the page script:', error));
  };
  settingsValue.watch(() => follow(true));
  watchPermissions(() => follow(true));
  siteIconCacheValue.watch(onBookmarks);
  follow(false);
}

type Listen = (listener: () => void) => void;

function isPageBarRequest(type: unknown): boolean {
  return (
    type !== PAGE_BAR_MESSAGE.changed &&
    Object.values(PAGE_BAR_MESSAGE).some((known) => known === type)
  );
}

/** The tab of the web page this extension's script wrote from; null for any other sender. */
function pageTab({ id, tab, url, frameId }: Browser.runtime.MessageSender): PageBarTab | null {
  if (id !== browser.runtime.id || frameId !== 0 || tab?.id === undefined) return null;
  return url && isWebUrl(url) ? { ...tab, id: tab.id, url } : null;
}
