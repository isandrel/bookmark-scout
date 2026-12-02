import { BookmarkCheck, FilePlus, Pencil } from 'lucide-react';
import { useMemo } from 'react';
import type { BookmarkTreeNode } from '@/types';

type CurrentPageLineProps = {
  folders: readonly BookmarkTreeNode[];
  page: { title: string; url: string } | null;
  /** The editable first line: the saved bookmark's title when there is one, else the page's. */
  title: string;
  onTitleChange: (title: string) => void;
};

type SavedBookmark = {
  title: string;
  /** Folder path, outermost first, the root left out. */
  path: string[];
};

/** Every bookmark of `url`, in tree order, with the name already stored for it. */
function findSavedBookmarks(tree: readonly BookmarkTreeNode[], url: string): SavedBookmark[] {
  const found: SavedBookmark[] = [];
  const visit = (nodes: readonly BookmarkTreeNode[], parents: string[]) => {
    for (const node of nodes) {
      if (node.url === url) found.push({ title: node.title, path: parents });
      if (!node.children) continue;
      visit(node.children, isBookmarkTreeRoot(node) ? parents : [...parents, node.title]);
    }
  };
  visit(tree, []);
  return found;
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
        path: await getBookmarkFolderPath(node.parentId),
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

/**
 * One line under the popup and side panel search box naming the page a folder click saves, with
 * an editable title, and a second one naming where the page is already saved, so a save into
 * another folder is a known second copy. Follows the tree, so a save shows at once. Hidden while
 * the page is unknown (the side panel before tab access) and, like the other optional lines,
 * below 400px of height.
 */
export function CurrentPageLine({ folders, page, title, onTitleChange }: CurrentPageLineProps) {
  const url = page?.url;
  const savedIn = useMemo(() => {
    if (!url) return [];
    // The tree is empty until it loads; until then, what was read before the first render.
    if (folders.length === 0 && savedBeforeTree?.url === url) {
      return savedBeforeTree.saved.map((bookmark) => bookmark.path);
    }
    return findSavedBookmarks(folders, url).map((bookmark) => bookmark.path);
  }, [folders, url]);
  if (!page) return null;
  const savedText =
    savedIn.length > 0
      ? t(
          'qaPopup_alreadySavedIn',
          formatList(
            savedIn.map((path) =>
              path
                .map((folderTitle) => getBookmarkDisplayTitle(folderTitle))
                .join(FOLDER_PATH_SEPARATOR),
            ),
          ),
        )
      : null;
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
      {savedText && (
        <p data-testid="current-page-saved-in" title={savedText} className={lineClassName}>
          <BookmarkCheck aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{savedText}</span>
          <span className="ml-auto flex shrink-0 items-center gap-0.5">
            <IndexTabTextButton url={page.url} />
            <CaptureCoverButton url={page.url} />
          </span>
        </p>
      )}
    </>
  );
}
