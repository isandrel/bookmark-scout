/**
 * Messages between the fixed bookmarks bar injected into web pages and the background.
 * Content scripts cannot use the bookmarks API, so the background reads the bar for them.
 */

/** Ask for the browser's bookmarks bar, as a tree of displayable items. */
export const WEB_BOOKMARKS_BAR_MESSAGE = 'web-bookmarks-bar/get' as const;

export type WebBookmarksBarItem = {
  id: string;
  title: string;
  url?: string;
  children?: WebBookmarksBarItem[];
};

export type WebBookmarksBarResponse = {
  items: WebBookmarksBarItem[];
};
