/**
 * Background side of the fixed bookmarks bar injected into web pages. The bookmark tree is
 * returned at once so the bar can render immediately; icons are resolved afterwards on a separate
 * port and sent as each one becomes available.
 */
import { getBookmarkDisplayTitle } from '@/lib/bookmark-tree';
import { defaultSettings, type Settings } from '@/lib/settings-schema';
import { getSettings } from '@/lib/settings-storage';
import {
  buildSiteIconLookup,
  getSiteIconCache,
  lookupSiteIconFromLookup,
  type SiteIconLookup,
} from '@/lib/site-icon-storage';
import { isOpenableBookmarkUrl } from '@/lib/url-domain';
import {
  WEB_BOOKMARKS_BAR_ICONS_PORT,
  WEB_BOOKMARKS_BAR_MESSAGE,
  type WebBookmarksBarFaviconDisplay,
  type WebBookmarksBarIconsMessage,
  type WebBookmarksBarIconsRequest,
  type WebBookmarksBarItem,
  type WebBookmarksBarResponse,
  type WebBookmarksBarSettings,
} from '@/lib/web-bookmarks-bar-protocol';
import { fetchBookmarkTree, findBookmarksBarFolder, getSiteIconUrl } from '@/services/bookmarks';
import { hasPermission } from '@/services/permissions';
import type { BookmarkTreeNode } from '@/types';

type ResolvedIcon = NonNullable<WebBookmarksBarItem['icon']>;
type IconResolver = (pageUrl: string) => Promise<ResolvedIcon | null>;
const MAX_BROWSER_ICON_BYTES = 512 * 1024;
const BASE64_CHUNK_BYTES = 0x2000;
const FAVICON_SIZES = new Set([16, 24, 32]);

/** Web pages cannot load the extension's `_favicon/` endpoint, so hand them a data URL instead. */
async function blobToDataUrl(blob: Blob): Promise<string | null> {
  const contentType = blob.type || 'image/png';
  if (!contentType.startsWith('image/')) return null;
  if (blob.size === 0 || blob.size > MAX_BROWSER_ICON_BYTES) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let index = 0; index < bytes.length; index += BASE64_CHUNK_BYTES) {
    binary += String.fromCharCode(...bytes.subarray(index, index + BASE64_CHUNK_BYTES));
  }
  return `data:${contentType};base64,${btoa(binary)}`;
}

async function fetchBrowserIcon(url: string): Promise<ResolvedIcon | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const src = await blobToDataUrl(await response.blob());
    return src ? { src, source: 'browser' } : null;
  } catch {
    return null;
  }
}

/**
 * Saved site icons first, then the browser's cache when its setting and permission allow it.
 * Repeated URLs share one fetch, so opening a folder does not refetch icons already resolved.
 */
function createIconResolver(
  lookup: SiteIconLookup,
  requestSize: number,
  useBrowserCache: boolean,
): IconResolver {
  const pending = new Map<string, Promise<ResolvedIcon | null>>();
  return (pageUrl) => {
    const saved = lookupSiteIconFromLookup(lookup, pageUrl);
    if (saved) return Promise.resolve({ src: saved, source: 'saved' });
    if (!useBrowserCache) return Promise.resolve(null);
    const iconUrl = getSiteIconUrl(pageUrl, requestSize, undefined, true);
    if (!iconUrl) return Promise.resolve(null);
    const inFlight = pending.get(iconUrl);
    if (inFlight) return inFlight;
    const task = fetchBrowserIcon(iconUrl);
    pending.set(iconUrl, task);
    return task;
  };
}

function normalizedSize(value: number): number {
  return FAVICON_SIZES.has(value) ? value : defaultSettings.faviconSize;
}

async function createPortResolver(size: number): Promise<IconResolver> {
  const [settings, browserCacheAllowed, cache] = await Promise.all([
    getSettings(),
    hasPermission('browserIcons'),
    getSiteIconCache(),
  ]);
  if (!settings.showFavicons) return () => Promise.resolve(null);
  return createIconResolver(
    buildSiteIconLookup(cache),
    normalizedSize(size) * 2,
    settings.browserIconCache && browserCacheAllowed,
  );
}

function toItems(nodes: readonly BookmarkTreeNode[]): WebBookmarksBarItem[] {
  return nodes.flatMap((node) => {
    if (node.type === 'separator') return [];
    if (node.children !== undefined) {
      return [
        {
          id: node.id,
          title: getBookmarkDisplayTitle(node.title),
          children: toItems(node.children),
        },
      ];
    }
    if (!isOpenableBookmarkUrl(node.url)) return [];
    return [{ id: node.id, title: getBookmarkDisplayTitle(node.title), url: node.url }];
  });
}

function defaultFavicon(): WebBookmarksBarFaviconDisplay {
  return { show: defaultSettings.showFavicons, size: defaultSettings.faviconSize };
}

/** The subset of settings the injected bar needs to draw itself. */
function barSettings(settings: Settings): WebBookmarksBarSettings {
  return {
    enabled: settings.webBarEnabled,
    iconStyle: settings.webBarIconStyle,
    itemMaxWidth: settings.webBarItemMaxWidth,
    menuMultiColumn: settings.webBarMenuMultiColumn,
    menuColumnWidth: settings.webBarMenuColumnWidth,
    menuMaxRows: settings.webBarMenuMaxRows,
    hoverMenu: settings.webBarHoverMenu,
    hoverEdgePx: settings.webBarHoverEdgePx,
    hoverOpenDelayMs: settings.webBarHoverOpenDelayMs,
    hoverCloseDistancePx: settings.webBarHoverCloseDistancePx,
    newestFirst: settings.webBarNewestFirst,
    iconsOnly: settings.webBarIconsOnly,
    newTabAlways: settings.webBarNewTabAlways,
    middleClickFolder: settings.webBarMiddleClickFolder,
    displayMode: settings.webBarDisplayMode,
  };
}

function isIconsRequest(value: unknown): value is WebBookmarksBarIconsRequest {
  if (!value || typeof value !== 'object') return false;
  const request = value as Partial<WebBookmarksBarIconsRequest>;
  return (
    typeof request.size === 'number' &&
    Array.isArray(request.links) &&
    request.links.every(
      (link) =>
        link &&
        typeof link.id === 'string' &&
        typeof link.url === 'string',
    )
  );
}

function registerIconPort(): void {
  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== WEB_BOOKMARKS_BAR_ICONS_PORT || !port.sender?.tab) return;
    let closed = false;
    let resolver: Promise<IconResolver> | undefined;
    port.onDisconnect.addListener(() => {
      closed = true;
    });
    port.onMessage.addListener((message) => {
      if (!isIconsRequest(message) || message.links.length === 0) return;
      resolver ??= createPortResolver(message.size);
      void resolver
        .then(async (resolve) => {
          await Promise.all(
            message.links.map(async (link) => {
              const icon = await resolve(link.url);
              if (closed || !icon) return;
              try {
                port.postMessage({ id: link.id, icon } satisfies WebBookmarksBarIconsMessage);
              } catch {
                closed = true;
              }
            }),
          );
        })
        .catch(() => undefined);
    });
  });
}

/** Registers both sides of the injected bar. Content scripts always have a `sender.tab`. */
export function registerWebBookmarksBar(): void {
  registerIconPort();
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (
      !message ||
      typeof message !== 'object' ||
      (message as { type?: unknown }).type !== WEB_BOOKMARKS_BAR_MESSAGE ||
      !sender.tab
    ) {
      return undefined;
    }
    void (async () => {
      const [settings, tree] = await Promise.all([getSettings(), fetchBookmarkTree()]);
      const favicon: WebBookmarksBarFaviconDisplay = {
        show: settings.showFavicons,
        size: settings.faviconSize,
      };
      const bar = findBookmarksBarFolder(tree);
      const response: WebBookmarksBarResponse = {
        items: toItems(bar?.children ?? []),
        favicon,
        settings: barSettings(settings),
      };
      sendResponse(response);
    })().catch(() => {
      sendResponse({
        items: [],
        favicon: defaultFavicon(),
        settings: barSettings(defaultSettings),
      } satisfies WebBookmarksBarResponse);
    });
    return true;
  });
}
