import { MoreHorizontal } from 'lucide-react';
import { Fragment } from 'react';
import { z } from 'zod';

const pathConfig = readConfig(
  'ui/popup-breadcrumb',
  z.strictObject({ max_folders: z.number().int().min(2) }),
);

const FOLDER_BUTTON_CLASS =
  'rounded-sm hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring';

/** Stands for the path in the translated sentence, whose words may go before or after it. */
const PATH_SLOT = '\u0000';

/**
 * "Already saved in" with the folders of the page's bookmark as buttons. A deep path shows its
 * first folder, a "…" menu with the folders in between, and its last folders
 * (`config/ui/popup-breadcrumb.toml`); when it is still too long, the folders before the last
 * shrink first, so the one holding the bookmark stays readable. A page saved in several folders
 * shows the first path, as the line's name and Locate start with, and a "+N" menu with the others.
 */
export function SavedFolderPath({
  saved,
  onOpenFolder,
}: {
  saved: readonly SavedPageBookmark[];
  onOpenFolder: (folderId: string) => void;
}) {
  const [first, ...copies] = saved;
  if (!first) return null;
  const { path } = first;
  // The other folders holding the page, each once however many copies it has.
  const others = new Map(
    copies.flatMap((copy) => {
      const folder = copy.path.at(-1);
      return folder ? [[folder.id, folderPathText(copy.path)] as const] : [];
    }),
  );
  others.delete(path.at(-1)?.id ?? '');
  const { head, hidden, tail } = collapseFolderPath(path, pathConfig.max_folders);
  const [before = '', after = ''] = t('qaPopup_alreadySavedIn', PATH_SLOT).split(PATH_SLOT);
  const separator = (
    <span aria-hidden="true" className="shrink-0 whitespace-pre">
      {FOLDER_PATH_SEPARATOR}
    </span>
  );

  const renderFolder = (folder: PathFolder) => {
    const title = getBookmarkDisplayTitle(folder.title);
    const isLast = folder.id === path.at(-1)?.id;
    return (
      <Fragment key={folder.id}>
        {folder.id !== path[0]?.id && separator}
        <button
          type="button"
          title={title}
          data-testid="saved-path-folder"
          onClick={() => onOpenFolder(folder.id)}
          className={cn(
            'truncate',
            FOLDER_BUTTON_CLASS,
            isLast ? 'min-w-8 shrink text-foreground' : 'min-w-5 shrink-[99]',
          )}
        >
          {title}
        </button>
      </Fragment>
    );
  };

  return (
    <nav aria-label={t('bookmarks_breadcrumb')} className="flex min-w-0 items-center">
      <span className="min-w-10 shrink truncate whitespace-pre">{before}</span>
      {head.map(renderFolder)}
      {hidden.length > 0 && (
        <>
          {separator}
          <FolderPathMenu
            label={t('bookmarks_breadcrumbHidden', String(hidden.length))}
            items={hidden.map(({ id, title }) => ({ id, text: getBookmarkDisplayTitle(title) }))}
            onSelect={onOpenFolder}
            className={FOLDER_BUTTON_CLASS}
            testId="saved-path-hidden"
          >
            <MoreHorizontal aria-hidden="true" className="size-3.5" />
          </FolderPathMenu>
        </>
      )}
      {tail.map(renderFolder)}
      {after && <span className="shrink-0 whitespace-pre">{after}</span>}
      {others.size > 0 && (
        <FolderPathMenu
          label={t('popup_savedPageOtherFolders', String(others.size))}
          items={[...others].map(([id, text]) => ({ id, text }))}
          onSelect={onOpenFolder}
          className={cn('ml-1 px-1', FOLDER_BUTTON_CLASS)}
          testId="saved-path-others"
        >
          {t('bookmarks_cardMoreTags', String(others.size))}
        </FolderPathMenu>
      )}
    </nav>
  );
}
