/**
 * The folders open in the popup and side panel tree when it was last closed, for Expand on Open's
 * "As last left" (`popupExpandOnOpen`), and which folders that setting opens when the tree first
 * loads (`initialExpandedFolders`) and which row it scrolls to (`expandOnOpenTarget`).
 */
import { z } from 'zod';
import type { BookmarkTreeNode } from '@/types';

/** At most this many folder ids are remembered, so the item stays small. */
const MAX_REMEMBERED_FOLDERS = POPUP_TREE_VIEW.max_remembered_folders;

const folderIdsSchema = z.array(z.string().max(INPUT_LIMITS.chars.folder_id));

export const popupExpandedFoldersValue = defineStoredValue<string[]>(
  STORAGE_ITEMS.popupExpandedFolders,
  {
    parse: (raw) => {
      const parsed = folderIdsSchema.safeParse(raw);
      return parsed.success ? [...new Set(parsed.data)].slice(0, MAX_REMEMBERED_FOLDERS) : [];
    },
    empty: [],
    isEmpty: (ids) => ids.length === 0,
  },
);

/** Remembers the open folders, at most `MAX_REMEMBERED_FOLDERS` of them. */
export async function rememberExpandedFolders(ids: readonly string[]): Promise<void> {
  await popupExpandedFoldersValue.set([...new Set(ids)].slice(0, MAX_REMEMBERED_FOLDERS));
}

/** Every folder id in the tree. */
function treeFolderIds(nodes: readonly BookmarkTreeNode[], into = new Set<string>()): Set<string> {
  for (const node of nodes) {
    if (node.children === undefined) continue;
    into.add(node.id);
    treeFolderIds(node.children, into);
  }
  return into;
}

/** What Expand on Open's modes open to, besides the tree itself. */
export type ExpandOnOpenContext = {
  /** The folders open when the tree was last closed ("last"). */
  remembered: readonly string[];
  /** The folder of the last save ("last_saved"). */
  lastSavedFolderId?: string | undefined;
  /** The current page's URL ("current_page"). */
  currentPageUrl?: string | undefined;
  /** The folder picked in Options ("chosen"). */
  chosenFolderId?: string | undefined;
};

/** The first node `matches` takes, with the folder rows around it, outermost first. */
function pathTo(
  nodes: readonly BookmarkTreeNode[],
  matches: (node: BookmarkTreeNode) => boolean,
): { node: BookmarkTreeNode; folders: string[] } | undefined {
  for (const node of nodes) {
    if (matches(node)) return { node, folders: [] };
    if (node.children === undefined) continue;
    const found = pathTo(node.children, matches);
    // The invisible browser root is never a row, so it is never opened.
    const around = isBookmarkTreeRoot(node) ? [] : [node.id];
    if (found) return { node: found.node, folders: [...around, ...found.folders] };
  }
  return undefined;
}

/**
 * The folders to open to show the row `id` (a bookmark or folder), outermost first, for Locate and
 * After Saving. Undefined when the row is not in the tree.
 */
export function foldersAroundRow(
  tree: readonly BookmarkTreeNode[],
  id: string,
): string[] | undefined {
  return pathTo(tree, (node) => node.id === id)?.folders;
}

/**
 * The row Expand on Open scrolls to, and the folders it opens to show it: the folder and every
 * folder around it for a folder, the folders around it for the current page's bookmark (its first,
 * in tree order, as the line naming the page shows). Undefined when the mode names no row, or the
 * row is not in the tree (a folder deleted since, a page not saved).
 */
export function expandOnOpenTarget(
  mode: PopupExpandOnOpen,
  tree: readonly BookmarkTreeNode[],
  context: ExpandOnOpenContext,
): { rowId: string; folders: string[] } | undefined {
  if (mode === 'current_page') {
    const url = context.currentPageUrl;
    if (!url) return undefined;
    const found = pathTo(tree, (node) => node.url === url);
    return found && { rowId: found.node.id, folders: found.folders };
  }
  const folderId =
    mode === 'last_saved'
      ? context.lastSavedFolderId
      : mode === 'chosen'
        ? context.chosenFolderId
        : undefined;
  if (!folderId) return undefined;
  const found = pathTo(tree, (node) => node.id === folderId && node.children !== undefined);
  return found && { rowId: found.node.id, folders: [...found.folders, found.node.id] };
}

/**
 * The folders open when the tree first loads: none, the bookmarks bar, those remembered from
 * last time that still exist, or the path to the folder or bookmark a mode names
 * (`expandOnOpenTarget`), none when it is gone.
 */
export function initialExpandedFolders(
  mode: PopupExpandOnOpen,
  tree: readonly BookmarkTreeNode[],
  context: ExpandOnOpenContext,
): string[] {
  if (mode === 'none') return [];
  if (mode === 'bookmarks_bar') {
    const bar = findBookmarksBarFolder(tree);
    return bar ? [bar.id] : [];
  }
  if (mode === 'last') {
    const existing = treeFolderIds(tree);
    return context.remembered.filter((id) => existing.has(id));
  }
  return expandOnOpenTarget(mode, tree, context)?.folders ?? [];
}
