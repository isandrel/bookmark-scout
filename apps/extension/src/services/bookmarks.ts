/**
 * Browser bookmarks API service layer.
 * Centralizes all browser bookmarks API interactions.
 */

import { z } from 'zod';
import type { LinkOpenTarget } from '@/lib/settings-schema';
import type { BookmarkTreeNode } from '@/types';

const undoConfig = readConfig(
  'bookmarks/undo',
  z.strictObject({ deletion_undo_window_ms: z.number().int().positive() }),
);

/** How long a deletion can be undone from the popup or side panel. */
export const BOOKMARK_DELETION_UNDO_WINDOW_MS = undoConfig.deletion_undo_window_ms;

/** Firefox's bookmarks toolbar has a fixed GUID and no `folderType`. */
const FIREFOX_TOOLBAR_FOLDER_ID = 'toolbar_____';

export type RecoverableBookmarkNode = {
  /** The browser id it had when captured; a recreated node gets a new one. */
  id?: string;
  title: string;
  url?: string;
  index?: number;
  /** Firefox separators have no URL or children and must not be recreated as folders. */
  type?: 'separator';
  /** Tags and summary stored for the node, re-keyed to its new ID on restore. */
  metadata?: StoredBookmarkMetadata;
  children?: RecoverableBookmarkNode[];
};

export type BookmarkDeletionSnapshot = {
  parentId: string;
  node: RecoverableBookmarkNode;
  /** Epoch milliseconds after which the snapshot is no longer restorable. */
  expiresAt: number;
  /** Browser ID of the deleted node, used to find its place among siblings on restore. */
  id?: string;
};

// Per-folder reference order of children, including deleted ones that can still be restored
// (tombstones, with their expiry), so several undos in any order rebuild the original order.
const siblingOrders = new Map<string, string[]>();
const restorableDeletions = new Map<string, number>();

function isRestorableDeletion(id: string, now: number): boolean {
  return (restorableDeletions.get(id) ?? Number.NEGATIVE_INFINITY) >= now;
}

async function rememberSiblingOrder(parentId: string, id: string, expiresAt: number, now: number) {
  for (const [deletedId, expiry] of restorableDeletions) {
    if (expiry < now) restorableDeletions.delete(deletedId);
  }
  const children = await requireBookmarksApi().getChildren(parentId);
  siblingOrders.set(
    parentId,
    mergeSiblingOrder(
      siblingOrders.get(parentId),
      children.map((child) => child.id),
      (siblingId) => isRestorableDeletion(siblingId, now),
    ),
  );
  restorableDeletions.set(id, expiresAt);
}

export type BookmarkRestoreErrorCode = 'expired' | 'parent-missing' | 'restore-failed';

export class BookmarkRestoreError extends Error {
  constructor(
    message: string,
    readonly code: BookmarkRestoreErrorCode,
  ) {
    super(message);
    this.name = 'BookmarkRestoreError';
  }
}

function toRecoverableNode(
  node: Browser.bookmarks.BookmarkTreeNode,
  metadataById: StoredBookmarkMetadataById,
  keepIds: boolean,
): RecoverableBookmarkNode {
  const nodeType = (node as { type?: string }).type;
  const metadata = metadataById[node.id];
  return {
    ...(keepIds ? { id: node.id } : {}),
    title: node.title,
    ...(node.url ? { url: node.url } : {}),
    ...(typeof node.index === 'number' ? { index: node.index } : {}),
    ...(nodeType === SEPARATOR_TYPE ? { type: SEPARATOR_TYPE } : {}),
    ...(metadata ? { metadata } : {}),
    ...(node.children
      ? {
          children: node.children.map((child) => toRecoverableNode(child, metadataById, keepIds)),
        }
      : {}),
  };
}

/**
 * Gets the favicon URL for a given page URL using Chrome's favicon API.
 * @param pageUrl - The URL of the page to get the favicon for
 * @param size - The size of the favicon (default: the favicon size setting's default)
 */
export function getFaviconUrl(pageUrl: string, size: number = defaultSettings.faviconSize): string {
  // The _favicon path is a Chromium feature, so it is not one of the typed public paths.
  const url = new URL(browser.runtime.getURL('/_favicon/' as '/'));
  url.searchParams.set('pageUrl', pageUrl);
  url.searchParams.set('size', size.toString());
  return url.toString();
}

/**
 * The icon to show for a bookmark: the icon saved by Refresh Site Icons for its origin, then the
 * browser's icon cache when `useBrowserCache` (Chrome and Edge, with the Use the browser's icon
 * cache setting on and the optional `favicon` permission granted), else null so the caller shows
 * its generic icon.
 */
export function getSiteIconUrl(
  pageUrl: string,
  size: number = defaultSettings.faviconSize,
  cachedIcon?: string | null,
  useBrowserCache = false,
): string | null {
  if (cachedIcon) return cachedIcon;
  return useBrowserCache ? getFaviconUrl(pageUrl, size) : null;
}

function requireBookmarksApi(): typeof browser.bookmarks {
  if (!browser?.bookmarks) throw new Error(t('error_bookmarksApiUnavailable'));
  return browser.bookmarks;
}

/**
 * Fetches the entire bookmark tree.
 * @returns Promise resolving to the bookmark tree
 */
export async function fetchBookmarkTree(): Promise<BookmarkTreeNode[]> {
  const tree = await requireBookmarksApi().getTree();
  return tree.map(toBookmarkTreeNode);
}

/** The id of every bookmark and folder, so data kept by id can drop what is gone. */
export async function fetchBookmarkIds(): Promise<Set<string>> {
  const ids = new Set<string>();
  const walk = (node: Browser.bookmarks.BookmarkTreeNode) => {
    ids.add(node.id);
    for (const child of node.children ?? []) walk(child);
  };
  for (const root of await requireBookmarksApi().getTree()) walk(root);
  return ids;
}

/** The whole tree as the browser gives it, with Firefox separators' `type`. */
export function fetchRawBookmarkTree(): Promise<Browser.bookmarks.BookmarkTreeNode[]> {
  return requireBookmarksApi().getTree();
}

/**
 * The bookmarks bar (Firefox: bookmarks toolbar) among the permanent folders of `tree`, found by
 * what each browser reports instead of a browser-specific id: Chrome's and Edge's `folderType`,
 * then Firefox's toolbar GUID, then the first permanent folder, where older Chrome versions
 * without `folderType` keep the bar.
 */
export function findBookmarksBarFolder<
  T extends Pick<BookmarkTreeNode, 'id' | 'parentId'> & {
    folderType?: string;
    children?: T[];
  },
>(tree: readonly T[]): T | undefined {
  const permanent = tree.filter(isBookmarkTreeRoot).flatMap((root) => root.children ?? []);
  return (
    permanent.find((folder) => folder.folderType === BOOKMARKS_BAR_FOLDER_TYPE) ??
    permanent.find((folder) => folder.id === FIREFOX_TOOLBAR_FOLDER_ID) ??
    permanent[0]
  );
}

/** Id of the bookmarks bar in this browser, or undefined when the tree has no folders. */
export async function getBookmarksBarId(): Promise<string | undefined> {
  return findBookmarksBarFolder(await requireBookmarksApi().getTree())?.id;
}

/**
 * Gets a single bookmark by ID.
 * @param id - The bookmark ID
 */
export async function getBookmark(id: string): Promise<Browser.bookmarks.BookmarkTreeNode> {
  const [result] = await requireBookmarksApi().get(id);
  if (!result) throw new Error(t('error_bookmarkNotFound'));
  return result;
}

/** Bookmarks and folders by ID, without their children; rejects if any of them is missing. */
export async function getBookmarksById(
  ids: readonly string[],
): Promise<Browser.bookmarks.BookmarkTreeNode[]> {
  const [first, ...rest] = ids;
  return first === undefined ? [] : requireBookmarksApi().get([first, ...rest]);
}

/** A folder on the way to an item. */
export type PathFolder = { id: string; title: string };

/**
 * Gets the named folders containing an item, from the browser's bookmark root
 * down to its immediate parent. The synthetic "Root" used by the manager is
 * not a browser bookmark ID.
 */
export async function getBookmarkPathFolders(parentId?: string): Promise<PathFolder[]> {
  const path: PathFolder[] = [];
  const visited = new Set<string>();
  let folderId = parentId;

  while (folderId && folderId !== 'Root' && !visited.has(folderId)) {
    visited.add(folderId);
    const folder = await getBookmark(folderId);
    // The browser's unnamed root has no parent and is represented by the UI label.
    if (folder.parentId) path.unshift({ id: folder.id, title: folder.title });
    folderId = folder.parentId;
  }

  return path;
}

/** The titles of `getBookmarkPathFolders`. */
export async function getBookmarkFolderPath(parentId?: string): Promise<string[]> {
  return (await getBookmarkPathFolders(parentId)).map((folder) => folder.title);
}

/**
 * Gets the direct children of a bookmark folder.
 */
export async function getBookmarkChildren(
  id: string,
): Promise<Browser.bookmarks.BookmarkTreeNode[]> {
  return requireBookmarksApi().getChildren(id);
}

/** Bookmarks saved with exactly this URL, anywhere in the tree; none for a URL the API rejects. */
export async function findBookmarksByUrl(
  url: string,
): Promise<Browser.bookmarks.BookmarkTreeNode[]> {
  try {
    const found = await requireBookmarksApi().search({ url });
    return found.filter((node) => Boolean(node.url));
  } catch {
    return [];
  }
}

/**
 * Creates a new bookmark or folder.
 * @param details - The bookmark creation details
 */
export async function createBookmark(details: {
  parentId?: string;
  index?: number;
  title?: string;
  url?: string;
  /** Firefox-only; Chrome has no separators and never receives this field. */
  type?: 'separator';
}): Promise<Browser.bookmarks.BookmarkTreeNode> {
  // Every write is noted first, so the History tells it from changes made elsewhere.
  return withBookmarkWriteNote(
    {
      kind: 'create',
      ...(details.parentId ? { parentId: details.parentId } : {}),
      title: details.title ?? '',
      ...(details.url ? { url: details.url } : {}),
    },
    () => requireBookmarksApi().create(details),
  );
}

/**
 * Moves a bookmark to a new location.
 * @param id - The bookmark ID
 * @param destination - The new parent folder ID and/or index
 */
export async function moveBookmark(
  id: string,
  destination: { parentId?: string; index?: number },
): Promise<Browser.bookmarks.BookmarkTreeNode> {
  return withBookmarkWriteNote(
    { kind: 'move', id, ...(destination.parentId ? { parentId: destination.parentId } : {}) },
    () => requireBookmarksApi().move(id, destination),
  );
}

/**
 * Moves an item so it ends up at `target.index` among the folder's children (clamped to the end).
 * Chrome counts the moved item itself when it goes further down its own folder and Firefox does
 * not, so the position is checked and corrected.
 */
export async function moveBookmarkToPosition(
  id: string,
  target: { parentId: string; index: number },
): Promise<Browser.bookmarks.BookmarkTreeNode> {
  const [live] = await requireBookmarksApi().get(id);
  const siblings = await getBookmarkChildren(target.parentId);
  const sameFolder = live?.parentId === target.parentId;
  const position = Math.min(target.index, sameFolder ? siblings.length - 1 : siblings.length);
  const index = sameFolder && (live?.index ?? 0) < position ? position + 1 : position;
  const moved = await moveBookmark(id, { parentId: target.parentId, index });
  if (moved.index === undefined || moved.index === position) return moved;
  return moveBookmark(id, { parentId: target.parentId, index: position });
}

/**
 * Moves an item to the top or bottom of its folder, or one place up or down. Does nothing for an
 * item without a parent or one already at that end of its folder.
 */
export async function moveBookmarkWithinFolder(
  item: { id: string; parentId?: string },
  direction: FolderMoveDirection,
  /** Makes the move; a history writer's `move` records it for undo. */
  move: (
    id: string,
    destination: { parentId: string; index: number },
  ) => Promise<unknown> = moveBookmark,
): Promise<void> {
  const { id, parentId } = item;
  if (!parentId) return;
  const siblings = await getBookmarkChildren(parentId);
  const currentIndex = siblings.findIndex((sibling) => sibling.id === id);
  if (currentIndex < 0) return;

  // The browser inserts before the item at the target index, counting the moved item itself,
  // so moving down one slot targets index + 2.
  const targetIndex = {
    top: 0,
    up: Math.max(0, currentIndex - 1),
    down: Math.min(siblings.length, currentIndex + 2),
    bottom: siblings.length,
  }[direction];
  if (direction === 'down' && currentIndex >= siblings.length - 1) return;
  if ((direction === 'up' || direction === 'top') && currentIndex === 0) return;
  await move(id, { parentId, index: targetIndex });
}

/**
 * Updates an existing bookmark.
 */
export async function updateBookmark(
  id: string,
  changes: Browser.bookmarks.UpdateChanges,
): Promise<Browser.bookmarks.BookmarkTreeNode> {
  return withBookmarkWriteNote(
    {
      kind: 'update',
      id,
      ...(changes.title !== undefined ? { title: changes.title } : {}),
      ...(changes.url !== undefined ? { url: changes.url } : {}),
    },
    () => requireBookmarksApi().update(id, changes),
  );
}

/**
 * Deletes a bookmark or folder (and all its contents).
 * @param id - The bookmark/folder ID
 */
export async function deleteBookmark(id: string): Promise<void> {
  return withBookmarkWriteNote({ kind: 'remove', id }, () => requireBookmarksApi().removeTree(id));
}

/**
 * Captures an in-memory snapshot of a bookmark or folder subtree before deletion
 * so it can be recreated within {@link BOOKMARK_DELETION_UNDO_WINDOW_MS}.
 */
/** A bookmark or folder with everything inside it, its tags and summaries, and its place. */
export type BookmarkSubtreeSnapshot = { parentId: string; node: RecoverableBookmarkNode };

/**
 * Reads a bookmark or folder with its subtree and stored metadata, so it can be recreated.
 * `keepIds` keeps each node's id, so the caller can map the recreated ids onto the old ones.
 */
export async function captureBookmarkSubtree(
  id: string,
  { keepIds = false }: { keepIds?: boolean } = {},
): Promise<BookmarkSubtreeSnapshot> {
  const [node] = await getBookmarkSubTree(id);
  if (!node?.parentId) {
    throw new Error(t('error_bookmarkNoParent'));
  }
  // Tags and summaries are keyed by browser ID, which changes when the tree is recreated.
  const metadataById = await getStoredBookmarkMetadata(subtreeIds(node)).catch(
    () => ({}) as StoredBookmarkMetadataById,
  );
  return { parentId: node.parentId, node: toRecoverableNode(node, metadataById, keepIds) };
}

export async function captureBookmarkDeletion(
  id: string,
  now: number = Date.now(),
): Promise<BookmarkDeletionSnapshot> {
  const { parentId, node } = await captureBookmarkSubtree(id);
  const expiresAt = now + BOOKMARK_DELETION_UNDO_WINDOW_MS;
  // Ordering is best effort: without it a restore falls back to the captured index.
  await rememberSiblingOrder(parentId, id, expiresAt, now).catch(() => undefined);
  return { parentId, node, expiresAt, id };
}

async function recreateBookmarkNode(
  node: RecoverableBookmarkNode,
  parentId: string,
  index: number | undefined,
  restoredMetadata: StoredBookmarkMetadataById,
  ids: Map<string, string>,
): Promise<Browser.bookmarks.BookmarkTreeNode> {
  const restored = await createBookmark({
    parentId,
    ...(typeof index === 'number' ? { index } : {}),
    title: node.title,
    ...(node.url ? { url: node.url } : {}),
    ...(node.type ? { type: node.type } : {}),
  });

  if (node.id) ids.set(node.id, restored.id);
  if (node.metadata) restoredMetadata[restored.id] = node.metadata;

  // Children are recreated in their captured order, so sequential indexes are always in bounds.
  const children = node.children ?? [];
  for (const [childIndex, child] of children.entries()) {
    await recreateBookmarkNode(child, restored.id, childIndex, restoredMetadata, ids);
  }
  return restored;
}

/**
 * Creates `node` and everything inside it under `parentId` (at `index`, else at the end), with
 * their tags and summaries. Resolves to the new root and the new id of every node that had one
 * (`old id -> new id`). A partly created tree is removed again before the error is thrown.
 */
/**
 * What a recreated subtree came back with. `metadataRestored` is false when the bookmarks are back
 * but their tags and summaries could not be stored again, which callers must report as a partial
 * restore, never as a complete one.
 */
export type RecreatedBookmarkSubtree = {
  root: Browser.bookmarks.BookmarkTreeNode;
  ids: Map<string, string>;
  metadataRestored: boolean;
};

export async function recreateBookmarkSubtree(
  node: RecoverableBookmarkNode,
  parentId: string,
  index?: number,
): Promise<RecreatedBookmarkSubtree> {
  const ids = new Map<string, string>();
  const restoredMetadata: StoredBookmarkMetadataById = {};
  let root: Browser.bookmarks.BookmarkTreeNode | undefined;
  try {
    root = await createBookmark({
      parentId,
      ...(typeof index === 'number' ? { index } : {}),
      title: node.title,
      ...(node.url ? { url: node.url } : {}),
      ...(node.type ? { type: node.type } : {}),
    });
    if (node.id) ids.set(node.id, root.id);
    if (node.metadata) restoredMetadata[root.id] = node.metadata;
    const children = node.children ?? [];
    for (const [childIndex, child] of children.entries()) {
      await recreateBookmarkNode(child, root.id, childIndex, restoredMetadata, ids);
    }
  } catch (error) {
    if (root) {
      try {
        await deleteBookmark(root.id);
      } catch {
        // Keep the original failure if best-effort rollback also fails.
      }
    }
    throw error;
  }
  let metadataRestored = true;
  if (Object.keys(restoredMetadata).length > 0) {
    // The bookmarks are already back; losing tags must not report the whole restore as failed,
    // nor as complete.
    await mergeStoredBookmarkMetadata(restoredMetadata, {
      tagMode: 'replace',
      summaryMode: 'replace',
      dedupeTags: true,
    }).catch((error: unknown) => {
      console.error('Failed to restore bookmark metadata:', error);
      metadataRestored = false;
    });
  }
  return { root, ids, metadataRestored };
}

/**
 * Recreates a captured deletion under its original parent. Browser-generated IDs and
 * dates are new. A partially restored tree is rolled back before the error is thrown.
 */
export async function restoreBookmarkDeletion(
  snapshot: BookmarkDeletionSnapshot,
  now: number = Date.now(),
): Promise<{ node: Browser.bookmarks.BookmarkTreeNode; metadataRestored: boolean }> {
  if (now > snapshot.expiresAt) {
    throw new BookmarkRestoreError(t('toast_restoreExpired'), 'expired');
  }

  const parent = await getBookmarkSubTree(snapshot.parentId).then(
    ([node]) => node,
    () => undefined,
  );
  if (!parent || parent.url) {
    throw new BookmarkRestoreError(t('toast_restoreParentMissing'), 'parent-missing');
  }
  const siblings = parent.children ?? [];

  // Other deletions may have been undone since, so place the item by the remembered order;
  // otherwise clamp the captured index so the browser accepts it.
  const order = siblingOrders.get(snapshot.parentId);
  const orderedIndex =
    snapshot.id && order
      ? findRestoreIndex(
          order,
          snapshot.id,
          new Map(siblings.map((sibling, position) => [sibling.id, position])),
        )
      : undefined;
  const index =
    orderedIndex ??
    (typeof snapshot.node.index === 'number'
      ? Math.min(snapshot.node.index, siblings.length)
      : undefined);

  let restoredRoot: Browser.bookmarks.BookmarkTreeNode;
  let metadataRestored: boolean;
  try {
    ({ root: restoredRoot, metadataRestored } = await recreateBookmarkSubtree(
      snapshot.node,
      snapshot.parentId,
      index,
    ));
  } catch (error) {
    throw new BookmarkRestoreError(
      getErrorMessage(error, 'toast_errorRestoringDeletion'),
      'restore-failed',
    );
  }

  if (snapshot.id) {
    // Later restores treat the recreated item as the one it replaces.
    restorableDeletions.delete(snapshot.id);
    const siblingOrder = siblingOrders.get(snapshot.parentId);
    const position = siblingOrder?.indexOf(snapshot.id) ?? -1;
    if (siblingOrder && position >= 0) siblingOrder[position] = restoredRoot.id;
  }
  return { node: restoredRoot, metadataRestored };
}

export async function getBookmarkSubTree(
  id: string,
): Promise<Browser.bookmarks.BookmarkTreeNode[]> {
  return requireBookmarksApi().getSubTree(id);
}

/** The bookmark or folder (with its subtree) as it is now, or undefined if it no longer exists. */
export async function getLiveBookmark(
  id: string,
): Promise<Browser.bookmarks.BookmarkTreeNode | undefined> {
  return getBookmarkSubTree(id).then(
    ([node]) => node,
    () => undefined,
  );
}

// ============================================================================
// Reviewed batch changes
// ============================================================================

/** The bookmark fields a reviewed change compares or writes. */
export type BookmarkFields = { title?: string; url?: string };

/** Values a reviewed change expects the live bookmark to still have, including its folder. */
export type BookmarkExpectation = BookmarkFields & { parentId?: string };

/** Where a reviewed move goes: an existing folder, or folders found or created inside it. */
export type BookmarkMoveTarget = {
  /** An existing folder. */
  parentId: string;
  /**
   * Folder titles under `parentId`, outermost first. Each is reused when a folder with that title
   * is already there and created otherwise; created folders are removed again by undo.
   */
  createPath?: readonly string[];
};

/**
 * One change a tool proposed and the user reviewed. Right before it is written, the live
 * bookmark is read again: if it no longer exists, differs from `expect`, or fails `check`, the
 * change is skipped, so a stale review never overwrites, moves, or deletes a newer edit.
 */
export type BookmarkChange = {
  id: string;
  /** The title the user reviewed, reported back in `issues`. */
  title: string;
  /** Values the live bookmark must still have. */
  expect?: BookmarkExpectation;
  /**
   * Any further condition, checked right before this change is made: on the live bookmark (with
   * its subtree), such as a duplicate key, or on others it depends on, such as a kept copy.
   */
  check?: (live: Browser.bookmarks.BookmarkTreeNode) => boolean | Promise<boolean>;
} & (
  | { kind: 'update'; set: BookmarkFields }
  | { kind: 'move'; to: BookmarkMoveTarget }
  | {
      kind: 'remove';
      /** Record it in the undo history so undo can recreate it; on by default. */
      undoable?: boolean;
    }
);

export type BookmarkChangeIssue = {
  id: string;
  title: string;
  /**
   * `deleted`: gone since the review; `changed`: edited or moved since the review. Either way it
   * was skipped. `failed`: the browser rejected the change.
   */
  reason: 'deleted' | 'changed' | 'failed';
};

export type BookmarkChangesUndoResult = {
  restored: number;
  failed: number;
  /** Restored items that came back without their tags and summaries; absent when none. */
  metadataNotRestored?: number;
  /** Nothing was reverted because the change was undone already, with Ctrl+Z. */
  alreadyUndone?: boolean;
};

export type BookmarkChangesResult = {
  applied: number;
  /** Changes left out because the bookmark was deleted or changed since the review. */
  skipped: number;
  /** Changes the browser rejected. */
  failed: number;
  /** One entry per skipped or failed change, in the order given. */
  issues: BookmarkChangeIssue[];
  /** Folders created for moves (see `BookmarkMoveTarget.createPath`). */
  foldersCreated: number;
  /** The undo history entry for what was applied; null when nothing undoable changed. */
  recorded: RecordedBookmarkChange | null;
  /** After this time (epoch milliseconds) `undo` is no longer offered; Ctrl+Z still works. */
  expiresAt: number;
  /**
   * Undoes the history entry, once: newest change first, each only while the bookmark still is
   * as the change left it, and created folders only while they are still empty. A later call
   * returns the first call's result; after Ctrl+Z undid the entry, it reverts nothing and says so.
   */
  undo(): Promise<BookmarkChangesUndoResult>;
};

/** What the applied changes did, for their undo history entry. */
function changesLabel(
  applied: readonly BookmarkChange[],
  tool: string | undefined,
): BookmarkHistoryLabel {
  const kinds = new Set(applied.map((change) => change.kind));
  const [kind] = kinds;
  const action: BookmarkHistoryAction =
    kinds.size !== 1 ? 'change' : kind === 'update' ? 'edit' : kind === 'move' ? 'move' : 'delete';
  return {
    action,
    count: Math.max(1, applied.length),
    ...(applied.length === 1 ? { title: applied[0].title } : {}),
    ...(tool ? { tool } : {}),
  };
}

function matchesFields(node: Browser.bookmarks.BookmarkTreeNode, fields: BookmarkExpectation = {}) {
  return (Object.keys(fields) as (keyof BookmarkExpectation)[]).every(
    (field) => fields[field] === undefined || node[field] === fields[field],
  );
}

/**
 * Removes folders a change created, newest (innermost) first, only while they are still empty:
 * one the user or another change put something in since is kept. Best effort; never throws.
 */
export async function removeEmptyFolders(
  ids: readonly string[],
  /** Removes one folder; a history writer's `remove` records it. */
  remove: (id: string) => Promise<void> = deleteBookmark,
): Promise<void> {
  for (const id of [...ids].reverse()) {
    const children = await getBookmarkChildren(id).catch(() => undefined);
    if (children?.length !== 0) continue;
    await remove(id).catch(() => undefined);
  }
}

/**
 * Finds or creates each folder of a move target and returns the innermost one. Folders are
 * created through `writer`, so undo removes them again, and counted in `created`.
 */
async function resolveMoveTarget(
  target: BookmarkMoveTarget,
  writer: BookmarkWriter,
  created: { count: number },
): Promise<string> {
  let parentId = target.parentId;
  for (const title of target.createPath ?? []) {
    const siblings = await getBookmarkChildren(parentId);
    const existing = siblings.find((sibling) => !sibling.url && sibling.title === title);
    if (existing) {
      parentId = existing.id;
      continue;
    }
    const folder = await writer.create({ parentId, title });
    created.count += 1;
    parentId = folder.id;
  }
  return parentId;
}

export type ApplyBookmarkChangesOptions = {
  /** The title message key of the Tools sidebar tool applying them, for the undo history. */
  tool?: string;
  /** A background task applying a larger change in parts: its id and this part. */
  part?: { jobId: string; index: number; of: number };
  /**
   * Where the Audit History says the change came from, when no page or tool the user worked in
   * made it (Smart Rules moving new bookmarks on their own).
   */
  origin?: { source: AuditSource; actor: AuditActor };
  /**
   * Refuse to start, throwing `AuditStoreError`, when the Audit History record cannot be stored
   * first, as for changes that remove bookmarks: Smart Rules' moves, which a rule decides, never
   * happen without a record to find and undo them by (R25).
   */
  requireRecord?: boolean;
  now?: number;
};

const bookmarkFieldsSchema = z.strictObject({
  title: z.string().optional(),
  url: z.string().optional(),
});

/**
 * A reviewed change a background task can keep and apply later: a `BookmarkChange` without
 * `check`, which is code and cannot be stored. Changes that need one apply in the page.
 */
export const storedBookmarkChangeSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    id: z.string().min(1),
    title: z.string(),
    expect: bookmarkFieldsSchema.extend({ parentId: z.string().optional() }).optional(),
    kind: z.literal('update'),
    set: bookmarkFieldsSchema,
  }),
  z.strictObject({
    id: z.string().min(1),
    title: z.string(),
    expect: bookmarkFieldsSchema.extend({ parentId: z.string().optional() }).optional(),
    kind: z.literal('move'),
    to: z.strictObject({
      parentId: z.string().min(1),
      createPath: z.array(z.string()).optional(),
    }),
  }),
  z.strictObject({
    id: z.string().min(1),
    title: z.string(),
    expect: bookmarkFieldsSchema.extend({ parentId: z.string().optional() }).optional(),
    kind: z.literal('remove'),
    undoable: z.boolean().optional(),
  }),
]) satisfies z.ZodType<BookmarkChange>;
export type StoredBookmarkChange = z.infer<typeof storedBookmarkChangeSchema>;

/**
 * Writes reviewed changes one by one, in order, re-checking each against the live bookmark
 * first. Every change is attempted; a skipped or failed one never stops the rest. What was
 * applied is one undo history entry (`recordBookmarkWrites`), so Ctrl+Z in the manager and the
 * returned `undo` revert it together, and only once.
 */
export async function applyBookmarkChanges(
  changes: readonly BookmarkChange[],
  { tool, part, origin, requireRecord = false, now = Date.now() }: ApplyBookmarkChangesOptions = {},
): Promise<BookmarkChangesResult> {
  const issues: BookmarkChangeIssue[] = [];
  const applied: BookmarkChange[] = [];
  const foldersCreated = { count: 0 };
  // Moves that share a target find or create its folders once.
  const moveTargets = new Map<string, Promise<string>>();

  const { recorded } = await recordBookmarkWrites(
    () => ({
      ...changesLabel(applied, tool),
      ...(part ? { part: { index: part.index, of: part.of } } : {}),
    }),
    async (writer) => {
      for (const change of changes) {
        const live = await getLiveBookmark(change.id);
        if (!live) {
          issues.push({ id: change.id, title: change.title, reason: 'deleted' });
          continue;
        }
        if (!matchesFields(live, change.expect) || (change.check && !(await change.check(live)))) {
          issues.push({ id: change.id, title: change.title, reason: 'changed' });
          continue;
        }
        try {
          if (change.kind === 'update') {
            await writer.update(change.id, change.set);
          } else if (change.kind === 'move') {
            if (!live.parentId) throw new Error(t('error_bookmarkNoParent'));
            const key = JSON.stringify([change.to.parentId, ...(change.to.createPath ?? [])]);
            let target = moveTargets.get(key);
            if (!target) {
              target = resolveMoveTarget(change.to, writer, foldersCreated);
              moveTargets.set(key, target);
            }
            await writer.move(change.id, { parentId: await target });
          } else if (change.undoable === false) {
            await deleteBookmark(change.id);
          } else {
            await writer.remove(change.id);
          }
          applied.push(change);
        } catch {
          issues.push({ id: change.id, title: change.title, reason: 'failed' });
        }
      }
    },
    {
      // Nothing is removed without a record of what went.
      required: requireRecord || changes.some((change) => change.kind === 'remove'),
      ...(part ? { jobId: part.jobId } : {}),
      ...origin,
      report: () => ({
        skipped: issues.map((issue) => ({ ...issue, failed: issue.reason === 'failed' })),
      }),
    },
  );

  let undone: Promise<BookmarkChangesUndoResult> | undefined;
  const undo = () => {
    undone ??= (async () => {
      if (!recorded) return { restored: 0, failed: 0 };
      const outcome = await undoRecordedBookmarkChange(recorded);
      if (!outcome) return { restored: 0, failed: 0, alreadyUndone: true };
      // Created folders are history operations too; count only the changes the user reviewed.
      const reviewed = applied.filter(
        (change) => change.kind !== 'remove' || change.undoable !== false,
      ).length;
      const restored = Math.min(outcome.applied, reviewed);
      return {
        restored,
        failed: reviewed - restored,
        ...(outcome.metadataNotRestored
          ? { metadataNotRestored: outcome.metadataNotRestored }
          : {}),
      };
    })();
    return undone;
  };

  return {
    applied: applied.length,
    skipped: issues.filter((issue) => issue.reason !== 'failed').length,
    failed: issues.filter((issue) => issue.reason === 'failed').length,
    issues,
    foldersCreated: foldersCreated.count,
    recorded,
    expiresAt: now + BOOKMARK_DELETION_UNDO_WINDOW_MS,
    undo,
  };
}

/**
 * Renames `targets` to `title` as one undo history entry. A bookmark renamed elsewhere since it
 * was read is left alone (`expect`), and `undo` takes back what was applied.
 */
export function renameBookmarks(
  targets: readonly { id: string; title: string }[],
  title: string,
): Promise<BookmarkChangesResult> {
  return applyBookmarkChanges(
    targets.map((target) => ({
      kind: 'update' as const,
      id: target.id,
      title: target.title,
      expect: { title: target.title },
      set: { title },
    })),
  );
}

/** Renames bookmark `id` to `title` when its name differs; the result, or null when unchanged. */
export async function renameBookmarkIfDifferent(
  id: string,
  title: string,
): Promise<BookmarkChangesResult | null> {
  const current = await getBookmark(id);
  if (current.title === title) return null;
  const result = await renameBookmarks([{ id, title: current.title }], title);
  return result.applied > 0 ? result : null;
}

/**
 * Opens a bookmark URL in a new foreground tab.
 */
export async function openBookmarkInNewTab(url: string): Promise<void> {
  await browser.tabs.create({ url, active: true });
}

/**
 * Where the manager opens several bookmarks: Chrome's Open, Open all in new tabs, in a new
 * window, and in an incognito (private) window.
 */
export type BookmarkOpenTarget = 'tabs' | 'background-tabs' | 'window' | 'private-window';

/**
 * Opens `urls` in new tabs (`tabs`: the first in front, as Enter does in Chrome's manager;
 * `background-tabs`: none in front) or together in a new (private) window.
 */
export async function openBookmarkUrls(
  urls: readonly string[],
  target: BookmarkOpenTarget,
): Promise<void> {
  if (urls.length === 0) return;
  if (target === 'window' || target === 'private-window') {
    await browser.windows.create({
      url: [...urls],
      ...(target === 'private-window' ? { incognito: true } : {}),
    });
    return;
  }
  for (const [index, url] of urls.entries()) {
    await browser.tabs.create({ url, active: target === 'tabs' && index === 0 });
  }
}

/**
 * Whether the manager can open a private window. Chrome and Edge let any extension create an
 * incognito (InPrivate) window unless a policy turns incognito off, which only the attempt
 * reveals; Firefox needs the extension to be allowed in private windows.
 */
export async function canOpenPrivateWindows(): Promise<boolean> {
  if (!browserProfile().privateWindowsNeedPermission) return true;
  return browser.extension.isAllowedIncognitoAccess().catch(() => false);
}

/**
 * Opens a clicked link where Settings > Behavior > Open links in says. The current tab is the
 * page showing the link: the manager or options tab, or the page behind the popup or side panel; or
 * `from`, the tab a page of its own shows the link in, which new tabs then open beside.
 */
export async function openUrl(
  url: string,
  target: LinkOpenTarget,
  from?: Pick<Browser.tabs.Tab, 'id' | 'index' | 'windowId'>,
): Promise<void> {
  if (target === 'current_tab') {
    await (from?.id === undefined
      ? browser.tabs.update({ url })
      : browser.tabs.update(from.id, { url }));
    return;
  }
  await browser.tabs.create({
    url,
    active: target === 'new_tab',
    ...(from ? { index: from.index + 1, windowId: from.windowId, openerTabId: from.id } : {}),
  });
}

/** The manager page, which Chrome and Edge also show as their Bookmarks page. */
export const BOOKMARK_MANAGER_PATH = '/bookmarks.html';

/**
 * Opens the bookmark manager in a new foreground tab, on `folderId` when given. Firefox cannot replace its bookmarks page,
 * so this is the only way in there. A new tab needs no permission; finding an open manager tab to
 * reuse would need `tabs`. With `folderId` it opens on that folder instead of the start folder.
 */
export async function openBookmarkManager(folderId?: string): Promise<void> {
  const query = folderId ? `?${new URLSearchParams({ [MANAGER_FOLDER_PARAM]: folderId })}` : '';
  await browser.tabs.create({
    url: browser.runtime.getURL(`${BOOKMARK_MANAGER_PATH}${query}`),
    active: true,
  });
}

/**
 * Hash that opens the manager's Tools sidebar on its Export Bookmarks card, the target of the
 * Options footer's Export Bookmarks button.
 */
export const MANAGER_EXPORT_HASH = 'export-bookmarks';

/** Hash that opens the manager's Background tasks, which the popup links to. */
export const MANAGER_TASKS_HASH = 'tasks';

/** Hash that opens the manager's Tools sidebar on the tab with Smart Rules. */
export const MANAGER_RULES_HASH = 'smart-rules';

/** Opens the manager on its Background tasks (`MANAGER_TASKS_HASH`). */
export async function openBackgroundTasks(): Promise<void> {
  await browser.tabs.create({
    url: browser.runtime.getURL(`${BOOKMARK_MANAGER_PATH}#${MANAGER_TASKS_HASH}`),
    active: true,
  });
}

/** Opens the manager with the Tools sidebar on its Export Bookmarks card (`MANAGER_EXPORT_HASH`). */
export async function openBookmarkExport(): Promise<void> {
  await browser.tabs.create({
    url: browser.runtime.getURL(`${BOOKMARK_MANAGER_PATH}#${MANAGER_EXPORT_HASH}`),
    active: true,
  });
}

/**
 * Gets the current active tab information. Its URL is readable through the toolbar popup's
 * activeTab or the optional `tabs` permission; without either it throws
 * `PermissionRequiredError('currentTab')`, so nothing is saved with an empty URL.
 */
export async function getCurrentTab(): Promise<Browser.tabs.Tab> {
  if (!browser?.tabs) throw new Error(t('error_tabsApiUnavailable'));
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error(t('error_noActiveTab'));
  if (!tab.url) throw new PermissionRequiredError('currentTab');
  return tab;
}
