/**
 * What the bookmark bar in web pages passes between the background (`services/page-bar.ts`) and
 * the script it registers for web pages (`entrypoints/page-bar/`). Types and names only, so the
 * script in the page stays small; the background checks every message it gets.
 */

/** Message `type`s, namespaced so they never match another feature's messages. */
export const PAGE_BAR_MESSAGE = {
  /** The page asks for its bar; the answer is null where it shows none. */
  get: 'page-bar/get',
  /** The page asks for what is in a folder of the bar, when its menu opens. */
  children: 'page-bar/children',
  /** The page asks to open a bookmark of the bar. */
  open: 'page-bar/open',
  /** The page asks to show a folder of the bar in the bookmark manager. */
  showFolder: 'page-bar/show-folder',
  /** "Hide on this site" in the bar's own menu. */
  hideSite: 'page-bar/hide-site',
  /** "Bookmark bar settings" in the bar's own menu. */
  openSettings: 'page-bar/open-settings',
  /** The background says the bar may have changed: the page asks for it again. */
  changed: 'page-bar/changed',
} as const;

/** A bookmark, folder, or separator as the bar shows it. */
export type PageBarItem =
  | { kind: 'bookmark'; id: string; title: string; url: string; icon?: string }
  | { kind: 'folder'; id: string; title: string }
  | { kind: 'separator' };

/** What is in a folder, and whether some was left out (`max_items` in config/ui/page-bar.toml). */
export type PageBarFolder = { id: string; items: PageBarItem[]; hasMore: boolean };

/**
 * Where a click asks to open a bookmark: as Open Bookmarks In says, or as the keys held or the
 * middle button say, like a link's.
 */
export const PAGE_BAR_OPEN_WHERE = ['setting', 'background_tab', 'new_tab', 'window'] as const;
export type PageBarOpenWhere = (typeof PAGE_BAR_OPEN_WHERE)[number];

/** Everything the bar shows, with every string already in the app language. */
export type PageBarView = {
  theme: 'light' | 'dark' | 'system';
  lang: string;
  dir: 'ltr' | 'rtl';
  display: 'always' | 'hover';
  position: 'top' | 'bottom';
  buttonStyle: 'icon_title' | 'icon';
  itemWidthPx: number;
  folder: PageBarFolder;
  labels: {
    bar: string;
    overflow: string;
    menu: string;
    hideSite: string;
    settings: string;
    empty: string;
    showAll: string;
  };
  heightPx: number;
  revealEdgePx: number;
  revealDelayMs: number;
  hideDelayMs: number;
  submenuDelayMs: number;
  menuMaxWidthPx: number;
  scanIntervalMs: number;
  reattachLimit: number;
};

export type PageBarRequest =
  | { type: typeof PAGE_BAR_MESSAGE.get }
  | { type: typeof PAGE_BAR_MESSAGE.children; folderId: string }
  | { type: typeof PAGE_BAR_MESSAGE.open; id: string; where: PageBarOpenWhere }
  | { type: typeof PAGE_BAR_MESSAGE.showFolder; folderId: string }
  | { type: typeof PAGE_BAR_MESSAGE.hideSite }
  | { type: typeof PAGE_BAR_MESSAGE.openSettings };
