/**
 * Background side of the fixed bookmarks bar injected into web pages. Only the background can
 * read bookmarks, so the content script asks for a plain tree of displayable items.
 */
import {
  WEB_BOOKMARKS_BAR_MESSAGE,
  type WebBookmarksBarItem,
  type WebBookmarksBarResponse,
} from '@/lib/web-bookmarks-bar-protocol';
import type { BookmarkTreeNode } from '@/types';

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

/** Registers the answer to the injected bar. Content scripts always have a `sender.tab`. */
export function registerWebBookmarksBar(): void {
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (
      !message ||
      typeof message !== 'object' ||
      (message as { type?: unknown }).type !== WEB_BOOKMARKS_BAR_MESSAGE ||
      !sender.tab
    ) {
      return undefined;
    }
    void fetchBookmarkTree().then(
      (tree) => {
        const bar = findBookmarksBarFolder(tree);
        const response: WebBookmarksBarResponse = {
          items: bar?.children ? toItems(bar.children) : [],
        };
        sendResponse(response);
      },
      () => sendResponse({ items: [] } satisfies WebBookmarksBarResponse),
    );
    return true;
  });
}
