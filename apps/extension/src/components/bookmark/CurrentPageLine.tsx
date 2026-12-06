import { BookmarkCheck, FilePlus, Folder, Pencil } from 'lucide-react';
import { Fragment, useMemo } from 'react';
import type { BookmarkFolderSegment } from '@/lib/bookmark-tree';
import type { BookmarkTreeNode } from '@/types';

type CurrentPageLineProps = {
  folders: readonly BookmarkTreeNode[];
  page: { title: string; url: string } | null;
  /** The editable first line: the saved bookmark's title when there is one, else the page's. */
  title: string;
  onTitleChange: (title: string) => void;
  /** The folder later saves start from when the page is not saved yet. */
  selectedFolderId: string | null;
  onSelectFolder: (folderId: string) => void;
  /** Recent folder's own name, for the first frame before the tree arrives. */
  selectedFolderFallback?: { id: string; path: readonly BookmarkFolderSegment[] };
};

type SavedBookmark = {
  title: string;
  /** Folder path, outermost first, the root left out. */
  path: BookmarkFolderSegment[];
};

/** Every bookmark of `url`, in tree order, with the name already stored for it. */
function findSavedBookmarks(tree: readonly BookmarkTreeNode[], url: string): SavedBookmark[] {
  const found: SavedBookmark[] = [];
  const visit = (nodes: readonly BookmarkTreeNode[], parents: BookmarkFolderSegment[]) => {
    for (const node of nodes) {
      if (node.url === url) found.push({ title: node.title, path: parents });
      if (!node.children) continue;
      const path = isBookmarkTreeRoot(node)
        ? parents
        : [...parents, { id: node.id, title: node.title }];
      visit(node.children, path);
    }
  };
  visit(tree, []);
  return found;
}

/** The preloaded path keeps ids too, so a breadcrumb is clickable before the tree arrives. */
async function getFolderSegments(parentId?: string): Promise<BookmarkFolderSegment[]> {
  const path: BookmarkFolderSegment[] = [];
  const visited = new Set<string>();
  let id = parentId;
  while (id && id !== 'Root' && !visited.has(id)) {
    visited.add(id);
    const folder = await getBookmark(id);
    if (folder.parentId) path.unshift({ id: folder.id, title: folder.title });
    id = folder.parentId;
  }
  return path;
}

/** The name of the first bookmark the page already has, or undefined when it is not saved. */
export function findSavedTitle(tree: readonly BookmarkTreeNode[], url: string): string | undefined {
  return findSavedBookmarks(tree, url)[0]?.title;
}

/** Where the current page is saved, read before the first render, for while the tree loads. */
let savedBeforeTree: { url: string; saved: SavedBookmark[] } | undefined;

/**
 * Reads the current page and where it is saved before the popup's first render
 * (`preloadPopupPage`), so both lines are on the first frame. The tree is still loading then,
 * so the folders come from the bookmarks of the page's URL and their parents.
 */
export async function preloadCurrentPageLine(): Promise<void> {
  const page = await preloadCurrentPage();
  if (!page) return;
  try {
    const nodes = (await findBookmarksByUrl(page.url)).filter((node) => node.url === page.url);
    const saved = await Promise.all(
      nodes.map(async (node) => ({
        title: node.title,
        path: await getFolderSegments(node.parentId),
      })),
    );
    savedBeforeTree = { url: page.url, saved };
  } catch {
    // The tree, once loaded, still shows where the page is saved.
  }
}

/** The saved name to show on the first frame, before the tree arrives. */
export function savedTitleBeforeTree(url: string): string | undefined {
  return savedBeforeTree?.url === url ? savedBeforeTree.saved[0]?.title : undefined;
}

const lineClassName = cn(
  'group flex h-6 shrink-0 items-center gap-1.5 border-b px-3 text-xs text-muted-foreground',
  '[@media(max-height:399px)]:hidden',
);

const BREADCRUMB_SEPARATOR = ' › ';

/** A path the user can navigate: each folder selects and reveals its row in the tree. */
function FolderBreadcrumb({
  path,
  onSelectFolder,
}: {
  path: readonly BookmarkFolderSegment[];
  onSelectFolder: (folderId: string) => void;
}) {
  return (
    <nav
      aria-label={path
        .map((part) => getBookmarkDisplayTitle(part.title))
        .join(BREADCRUMB_SEPARATOR)}
      data-testid="current-page-breadcrumb"
      className="flex min-w-0 items-center gap-0.5 overflow-hidden"
    >
      {path.map((segment, index) => (
        <Fragment key={`${segment.id}-${index}`}>
          {index > 0 && (
            <span aria-hidden="true" className="shrink-0 px-0.5 text-muted-foreground/60">
              {BREADCRUMB_SEPARATOR}
            </span>
          )}
          <button
            type="button"
            data-testid="current-page-breadcrumb-segment"
            data-folder-id={segment.id}
            title={path
              .slice(0, index + 1)
              .map((part) => getBookmarkDisplayTitle(part.title))
              .join(BREADCRUMB_SEPARATOR)}
            onClick={() => onSelectFolder(segment.id)}
            className="min-w-0 max-w-28 truncate rounded-sm px-0.5 text-xs text-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-1 focus-visible:ring-ring"
          >
            {getBookmarkDisplayTitle(segment.title)}
          </button>
        </Fragment>
      ))}
    </nav>
  );
}

/**
 * One line under the popup and side panel search box naming the page a folder click saves, with
 * an editable title, and below it the same Explorer-like folder breadcrumb the tree is at. A page
 * saved in several folders gets one breadcrumb row per actual bookmark, so saving again into a
 * different folder remains a known second copy. Hidden while the page is unknown (the side panel
 * before tab access) and, like the other optional lines, below 400px of height.
 */
export function CurrentPageLine({
  folders,
  page,
  title,
  onTitleChange,
  selectedFolderId,
  onSelectFolder,
  selectedFolderFallback,
}: CurrentPageLineProps) {
  const url = page?.url;
  const savedPaths = useMemo(() => {
    if (!url) return [];
    // The tree is empty until it loads; until then, what was read before the first render.
    if (folders.length === 0 && savedBeforeTree?.url === url) {
      return savedBeforeTree.saved.map((bookmark) => bookmark.path);
    }
    return findSavedBookmarks(folders, url).map((bookmark) => bookmark.path);
  }, [folders, url]);
  const selectedPath = useMemo(() => {
    if (!selectedFolderId) return [];
    const inTree = findFolderPath(folders, selectedFolderId);
    if (inTree) return inTree;
    if (selectedFolderFallback?.id === selectedFolderId) return [...selectedFolderFallback.path];
    return [];
  }, [folders, selectedFolderFallback, selectedFolderId]);
  if (!page) return null;
  // Already-saved pages show every saved location; other pages show where the next save goes.
  const paths = savedPaths.length > 0 ? savedPaths : selectedPath.length > 0 ? [selectedPath] : [];
  return (
    <>
      <div data-testid="current-page-line" title={title} className={lineClassName}>
        <FilePlus aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="shrink-0">{t('newcomer_pageToSaveLabel')}</span>
        <input
          data-testid="current-page-title-input"
          aria-label={t('newcomer_pageToSaveLabel')}
          value={title}
          onChange={(event) => onTitleChange(event.target.value)}
          onKeyDown={(event) => event.stopPropagation()}
          className={cn(
            'min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none',
            'placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring',
          )}
        />
        <Pencil
          aria-hidden="true"
          className={cn(
            'size-3 shrink-0 opacity-0',
            'group-hover:opacity-100 group-focus-within:opacity-100',
          )}
        />
      </div>
      <div data-testid="current-page-folder-path">
        {paths.map((path, index) => (
          <div
            key={`${index}-${path.map((part) => part.id).join('/')}`}
            data-testid={savedPaths.length > 0 ? 'current-page-saved-in' : undefined}
            title={path
              .map((part) => getBookmarkDisplayTitle(part.title))
              .join(BREADCRUMB_SEPARATOR)}
            className={lineClassName}
          >
            {savedPaths.length > 0 ? (
              <BookmarkCheck aria-hidden="true" className="size-3.5 shrink-0" />
            ) : (
              <Folder aria-hidden="true" className="size-3.5 shrink-0" />
            )}
            <FolderBreadcrumb path={path} onSelectFolder={onSelectFolder} />
            {savedPaths.length > 0 && index === 0 && (
              <span className="ml-auto flex shrink-0 items-center gap-0.5">
                <IndexTabTextButton url={page.url} />
                <CaptureCoverButton url={page.url} />
              </span>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
