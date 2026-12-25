import { BookmarkCheck, FilePlus, LocateFixed } from 'lucide-react';
import type { ComponentProps } from 'react';

/**
 * Reads the current page and its bookmarks before the popup's first render
 * (`preloadPopupPage`), so both lines are on the first frame (`preloadSavedPageBookmarks`).
 */
export function preloadCurrentPageLine(): Promise<void> {
  return preloadSavedPageBookmarks();
}

const lineClassName =
  'flex h-6 shrink-0 items-center gap-1.5 border-b px-3 text-xs text-muted-foreground [@media(max-height:399px)]:hidden';

/**
 * One line under the popup and side panel search box naming the page a folder click saves, so a
 * first-time user sees what the folders are for, and a second one naming where the page is
 * already saved, so a save into another folder is a known second copy. The name on the first
 * line can be edited (`useSaveTitle`, `EditableTitle`): before a save it names the bookmark the
 * next save makes, and once the page is saved it renames that bookmark. Follows the tree, so a
 * save shows at once. The second line's first button, and its shortcut (`popup.locate_saved_page`),
 * shows the page's bookmark in the tree (`onLocate`). With `onOpenFolder`
 * (`savedPageFolderClick`), the folders on it are buttons (`SavedFolderPath`), and with `onDelete`
 * (`savedPageDeleteButton`) its last button deletes the bookmark. Hidden while the page is unknown (the side
 * panel before tab access) and, like the other optional lines, below 400px of height.
 */
export function CurrentPageLine({
  saveTitle,
  onLocate,
  onOpenFolder,
  onDelete,
}: {
  saveTitle: SaveTitleState;
  onLocate: () => void;
  /** Opens a folder of the saved page's path; without it the path is plain text. */
  onOpenFolder?: (folderId: string) => void;
  /** Deletes bookmarks of the page; without it the line has no delete button. */
  onDelete?: ComponentProps<typeof DeleteSavedPageButton>['onDelete'];
}) {
  const { page, saved, editable, editing, title, renames } = saveTitle;
  const { popup } = usePageShortcuts();
  if (!page) return null;
  const text = t('newcomer_pageToSave', title);
  const label = renames ? t('popup_savedTitleLabel') : t('newcomer_pageToSaveLabel');
  const savedText =
    saved.length > 0
      ? t('qaPopup_alreadySavedIn', formatList(saved.map(({ path }) => folderPathText(path))))
      : null;
  return (
    <>
      {editable ? (
        <div data-testid="current-page-line" className={lineClassName}>
          <FilePlus aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="shrink-0">{label}</span>
          <EditableTitle
            value={title}
            editing={editing}
            label={label}
            keyShortcuts={ariaKeyShortcuts(popup.editSaveTitle)}
            onStartEditing={saveTitle.startEditing}
            onCommit={(next, reason) => void saveTitle.commit(next, reason)}
            onCancel={saveTitle.cancelEditing}
          />
        </div>
      ) : (
        <p data-testid="current-page-line" title={text} className={lineClassName}>
          <FilePlus aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{text}</span>
        </p>
      )}
      {savedText && (
        <div
          data-testid="current-page-saved-in"
          title={onOpenFolder ? undefined : savedText}
          className={lineClassName}
        >
          <BookmarkCheck aria-hidden="true" className="size-3.5 shrink-0" />
          {onOpenFolder ? (
            <SavedFolderPath saved={saved} onOpenFolder={onOpenFolder} />
          ) : (
            <span className="min-w-0 truncate">{savedText}</span>
          )}
          <span className="ml-auto flex shrink-0 items-center gap-0.5">
            <Button
              variant="ghost"
              size="icon"
              className="size-5 shrink-0"
              aria-label={t('popup_locateSavedPage')}
              aria-keyshortcuts={ariaKeyShortcuts(popup.locateSavedPage)}
              title={t('popup_locateSavedPage')}
              data-testid="locate-saved-page"
              onClick={onLocate}
            >
              <LocateFixed aria-hidden="true" className="size-3.5" />
            </Button>
            <IndexTabTextButton url={page.url} />
            <CaptureCoverButton url={page.url} />
            {onDelete && <DeleteSavedPageButton saved={saved} onDelete={onDelete} />}
          </span>
        </div>
      )}
    </>
  );
}
