/**
 * Messages between the fixed bookmarks bar injected into web pages and the background.
 * Content scripts cannot use the bookmarks API, so the background reads the bar for them.
 */

/** Ask for the browser's bookmarks bar, as a tree of displayable items. */
export const WEB_BOOKMARKS_BAR_MESSAGE = 'web-bookmarks-bar/get' as const;

/**
 * Icons arrive on a second, long-lived channel so a slow browser-icon lookup cannot hold up the
 * bookmarks tree. The content script asks for only the links it is about to show.
 */
export const WEB_BOOKMARKS_BAR_ICONS_PORT = 'web-bookmarks-bar-icons' as const;

/** Where a link icon came from, matching the popup's `data-icon-source` values. */
export type WebBookmarksBarIconSource = 'saved' | 'browser';

export type WebBookmarksBarIcon = {
  /** A data URL: web pages cannot load the extension's `_favicon/` endpoint. */
  src: string;
  source: WebBookmarksBarIconSource;
};

export type WebBookmarksBarItem = {
  id: string;
  title: string;
  url?: string;
  icon?: WebBookmarksBarIcon;
  children?: WebBookmarksBarItem[];
};

/** The same appearance settings the popup tree uses for its bookmark icons. */
export type WebBookmarksBarFaviconDisplay = {
  show: boolean;
  size: number;
};

/** The Options > Web bookmarks bar settings the injected bar needs. */
export type WebBookmarksBarSettings = {
  enabled: boolean;
  iconStyle: 'builtin' | 'popup';
  itemMaxWidth: number;
  menuMultiColumn: boolean;
  menuColumnWidth: number;
  menuMaxRows: number;
  hoverMenu: boolean;
  hoverEdgePx: number;
  hoverOpenDelayMs: number;
  hoverCloseDistancePx: number;
  newestFirst: boolean;
  iconsOnly: boolean;
  newTabAlways: boolean;
  middleClickFolder: boolean;
  displayMode: 'always' | 'hover';
};

export type WebBookmarksBarResponse = {
  items: WebBookmarksBarItem[];
  favicon: WebBookmarksBarFaviconDisplay;
  settings: WebBookmarksBarSettings;
};

export type WebBookmarksBarIconLink = {
  id: string;
  url: string;
};

export type WebBookmarksBarIconsRequest = {
  links: WebBookmarksBarIconLink[];
  /** Display size in CSS pixels; the background asks the browser for twice this. */
  size: number;
};

/** One message per resolved link, so icons appear as soon as each is ready. */
export type WebBookmarksBarIconsMessage = {
  id: string;
  icon: WebBookmarksBarIcon;
};
