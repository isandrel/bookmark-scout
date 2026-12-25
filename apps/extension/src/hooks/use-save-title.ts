/**
 * The name a popup or side panel save uses, shown and edited on the line naming the page under
 * the search box (`CurrentPageLine`). Options > Behavior > Save Title decides whether it can be
 * edited, which name a saved page shows, when an edit renames the saved bookmark, and which of
 * several copies a rename changes (`config/settings/behavior.toml`, `[save_title]`).
 *
 * A page not saved yet keeps the edited name as a draft that every save of this page uses (a
 * folder click, Enter in the search box, an AI suggestion). A saved page shows its bookmark's
 * name, and an edit renames that bookmark, with Undo. The draft goes when the page changes.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { BookmarkTreeNode } from '@/types';

/** A bookmark of the current page: its id, its name, and its folder path (the root left out). */
export type SavedPageBookmark = {
  id: string;
  title: string;
  path: PathFolder[];
  /** Set when the browser manages the bookmark (a policy), so it cannot be deleted. */
  unmodifiable?: 'managed' | undefined;
};

/** A folder path as text, e.g. "Bookmarks bar / Work / Docs". */
export function folderPathText(path: readonly PathFolder[]): string {
  return path.map((folder) => getBookmarkDisplayTitle(folder.title)).join(FOLDER_PATH_SEPARATOR);
}

/** Every bookmark of `url`, in tree order, with its folder path, outermost folder first. */
export function findSavedPageBookmarks(
  tree: readonly BookmarkTreeNode[],
  url: string,
): SavedPageBookmark[] {
  const saved: SavedPageBookmark[] = [];
  const visit = (nodes: readonly BookmarkTreeNode[], path: PathFolder[]) => {
    for (const node of nodes) {
      if (node.url === url) {
        saved.push({ id: node.id, title: node.title, path, unmodifiable: node.unmodifiable });
      }
      if (!node.children) continue;
      const folder = { id: node.id, title: node.title };
      visit(node.children, isBookmarkTreeRoot(node) ? path : [...path, folder]);
    }
  };
  visit(tree, []);
  return saved;
}

/** The current page's bookmarks, read before the first render, for while the tree loads. */
let savedBeforeTree: { url: string; saved: SavedPageBookmark[] } | undefined;

/**
 * Reads the current page and its bookmarks before the popup's first render
 * (`preloadPopupPage`), so the lines naming them are on the first frame. The tree is still
 * loading then, so the folders come from the bookmarks of the page's URL and their parents.
 */
export async function preloadSavedPageBookmarks(): Promise<void> {
  const page = await preloadCurrentPage();
  if (!page) return;
  try {
    const nodes = (await findBookmarksByUrl(page.url)).filter((node) => node.url === page.url);
    const saved = await Promise.all(
      nodes.map(async (node) => ({
        id: node.id,
        title: node.title,
        path: await getBookmarkPathFolders(node.parentId),
        unmodifiable: node.unmodifiable,
      })),
    );
    savedBeforeTree = { url: page.url, saved };
  } catch {
    // The tree, once loaded, still shows where the page is saved.
  }
}

/** The current page's bookmarks; follows the tree, so a save or rename shows at once. */
export function useSavedPageBookmarks(
  folders: readonly BookmarkTreeNode[],
  url: string | undefined,
): SavedPageBookmark[] {
  return useMemo(() => {
    if (!url) return [];
    // The tree is empty until it loads; until then, what was read before the first render.
    if (folders.length === 0 && savedBeforeTree?.url === url) return savedBeforeTree.saved;
    return findSavedPageBookmarks(folders, url);
  }, [folders, url]);
}

/** A success toast with Undo for a change `undo` takes back, and what Undo found. */
export function toastWithChangeUndo(
  title: string,
  description: string,
  undo: () => Promise<BookmarkChangesUndoResult>,
) {
  toast.withUndo({
    title,
    description,
    onUndo: async () => {
      const undone = await undo();
      if (undone.alreadyUndone) toast({ title: t('qaManager_alreadyUndone') });
      else if (undone.restored === 0) toast.error({ title: t('toast_undoChanged') });
    },
  });
}

/** What a rename says for a bookmark and for a folder. */
const RENAME_TOASTS = {
  bookmark: { done: 'toast_bookmarkRenamed', failed: 'toast_errorRenamingBookmark' },
  folder: { done: 'toast_folderRenamed', failed: 'toast_errorRenamingFolder' },
} as const satisfies Record<string, { done: MessageKey; failed: MessageKey }>;

/**
 * Renames `targets` to `title` and says so in a toast with Undo; a failure in a toast too. Each
 * target's `path` ends with the folder it is in, which the toast names.
 */
export async function renameWithUndo(
  targets: readonly SavedPageBookmark[],
  title: string,
  kind: keyof typeof RENAME_TOASTS = 'bookmark',
): Promise<void> {
  const messages = RENAME_TOASTS[kind];
  let result: BookmarkChangesResult;
  try {
    result = await renameBookmarks(targets, title);
  } catch (error) {
    toast.error({ title: t(messages.failed), description: getErrorMessage(error) });
    return;
  }
  if (result.applied === 0) {
    toast.error({ title: t(messages.failed), description: t('toast_undoChanged') });
    return;
  }
  const quoted = await quoteToastItemTitle(title);
  toastWithChangeUndo(
    t(messages.done),
    result.applied > 1
      ? t('toast_bookmarksRenamedDesc', [String(result.applied), quoted])
      : t('toast_bookmarkRenamedDesc', [
          quoted,
          await quoteToastItemTitle(targets[0]?.path.at(-1)?.title ?? ''),
        ]),
    result.undo,
  );
}

/**
 * The save title of the current page and how to edit it. `title` is what the line shows;
 * `saveTitle` is the name to pass to a save (undefined while editing is off, so saves keep the
 * page's title as before).
 */
export function useSaveTitle(folders: readonly BookmarkTreeNode[]) {
  const page = useCurrentPage();
  const saved = useSavedPageBookmarks(folders, page?.url);
  const { value: editable } = useSetting('saveTitleEditable');
  const { value: savedSource } = useSetting('saveTitleSavedSource');
  const { value: renameCommit } = useSetting('saveTitleRenameCommit');
  const { value: multiTarget } = useSetting('saveTitleMultiSavedTarget');
  const [draft, setDraft] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  // Another page (the side panel follows the active tab) starts from its own name.
  const pageUrl = page?.url;
  const pageTitle = page?.title;
  // biome-ignore lint/correctness/useExhaustiveDependencies: resets when the page changes
  useEffect(() => {
    setDraft(null);
    setEditing(false);
  }, [pageUrl, pageTitle]);

  /** The bookmark the line names once the page is saved, when it shows the bookmark's name. */
  const shown = editable && savedSource === 'bookmark' ? saved[0] : undefined;
  const defaultTitle = shown?.title ?? pageTitle ?? '';
  const title = draft ?? defaultTitle;
  const renameTargets = useMemo(
    () => (shown ? (multiTarget === 'all' ? saved : [shown]) : []),
    [multiTarget, saved, shown],
  );

  const commit = useCallback(
    async (text: string, reason: TitleCommitReason) => {
      setEditing(false);
      const next = text.trim();
      // An empty name puts the default back; nothing is ever saved without a name.
      if (!shown) {
        setDraft(next && next !== defaultTitle ? next : null);
        return;
      }
      setDraft(null);
      if (reason === 'blur' && renameCommit === 'explicit') return;
      if (!next || next === shown.title) return;
      await renameWithUndo(renameTargets, next);
    },
    [defaultTitle, renameCommit, renameTargets, shown],
  );

  const startEditing = useCallback(() => {
    if (editable && page) setEditing(true);
  }, [editable, page]);
  const cancelEditing = useCallback(() => setEditing(false), []);

  return {
    page,
    saved,
    editable,
    editing,
    title,
    /** True when an edit renames the saved bookmark rather than naming the next save. */
    renames: Boolean(shown),
    saveTitle: editable && page ? title : undefined,
    startEditing,
    cancelEditing,
    commit,
  };
}

export type SaveTitleState = ReturnType<typeof useSaveTitle>;
