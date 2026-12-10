/**
 * The folders open in the popup and side panel tree for Expand on Open's remembered modes
 * (`popupExpandOnOpen`). "As last left" remembers which folders were open; "As last saved"
 * remembers only the folder a bookmark was last saved into and resolves its path against the
 * current tree on open, like the manager's last folder.
 */
import { z } from 'zod';
import type { BookmarkTreeNode } from '@/types';

/** At most this many folder ids are remembered, so the item stays small. */
const MAX_REMEMBERED_FOLDERS = POPUP_TREE_VIEW.max_remembered_folders;

const folderIdsSchema = z.array(z.string().max(INPUT_LIMITS.chars.folder_id));

function normalizedFolderIds(ids: readonly string[]): string[] {
  return [...new Set(ids)].slice(0, MAX_REMEMBERED_FOLDERS);
}

function parseFolderIds(raw: unknown): string[] {
  const parsed = folderIdsSchema.safeParse(raw);
  return parsed.success ? normalizedFolderIds(parsed.data) : [];
}

function folderIdsValue(item: StorageItem) {
  return defineStoredValue<string[]>(item, {
    parse: parseFolderIds,
    empty: [],
    isEmpty: (ids) => ids.length === 0,
  });
}

/** The folders open when the popup or side panel was last closed. */
export const popupExpandedFoldersValue = folderIdsValue(STORAGE_ITEMS.popupExpandedFolders);

/** The folder a bookmark was last saved into from the popup or side panel. */
export const popupLastSavedFolderValue = defineStoredValue<string>(
  STORAGE_ITEMS.popupLastSavedFolder,
  {
    schema: z.string().max(INPUT_LIMITS.chars.folder_id),
    empty: '',
    isEmpty: (id) => id === '',
  },
);

/** Remembers the open folders for "As last left", at most `MAX_REMEMBERED_FOLDERS` of them. */
export async function rememberExpandedFolders(ids: readonly string[]): Promise<void> {
  await popupExpandedFoldersValue.set(normalizedFolderIds(ids));
}

/** Remembers only the target folder for "As last saved". */
export async function rememberLastSavedFolder(folderId: string): Promise<void> {
  await popupLastSavedFolderValue.set(folderId);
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

function folderParents(
  nodes: readonly BookmarkTreeNode[],
  parents = new Map<string, string | undefined>(),
): Map<string, string | undefined> {
  for (const node of nodes) {
    if (node.children === undefined) continue;
    parents.set(node.id, node.parentId);
    folderParents(node.children, parents);
  }
  return parents;
}

/**
 * The target folder and its ancestors, outermost first, so the saved bookmark is visible when the
 * tree opens. The invisible browser root is left out. An empty result means the folder is gone,
 * and the caller uses its default behavior instead.
 */
export function lastSavedFolderExpandedIds(
  tree: readonly BookmarkTreeNode[],
  folderId: string,
): string[] {
  if (!folderId) return [];
  const parents = folderParents(tree);
  if (!parents.has(folderId)) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  let current: string | undefined = folderId;
  while (current && parents.has(current) && !seen.has(current)) {
    const parent = parents.get(current);
    // The unnamed browser root has no parentId and is not a row in the tree.
    if (parent === undefined) break;
    ids.unshift(current);
    seen.add(current);
    current = parent;
  }
  return ids;
}

/**
 * The folders open when the tree first loads for "none", "bookmarks_bar", and "As last left".
 * "As last saved" uses `lastSavedFolderExpandedIds` with its own stored folder id.
 */
export function initialExpandedFolders(
  mode: PopupExpandOnOpen,
  tree: readonly BookmarkTreeNode[],
  remembered: readonly string[],
): string[] {
  if (mode === 'bookmarks_bar') {
    const bar = findBookmarksBarFolder(tree);
    return bar ? [bar.id] : [];
  }
  if (mode === 'last') {
    const existing = treeFolderIds(tree);
    return remembered.filter((id) => existing.has(id));
  }
  return [];
}
