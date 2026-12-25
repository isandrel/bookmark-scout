import { Trash2 } from 'lucide-react';
import { useRef } from 'react';

type DeleteSavedPageButtonProps = {
  saved: readonly SavedPageBookmark[];
  /**
   * Deletes the chosen bookmarks; `opener` reads the button focus returns to, which is another
   * element once one copy is left and the menu is gone.
   */
  onDelete: (bookmarks: readonly SavedPageBookmark[], opener: () => HTMLElement | null) => void;
};

/**
 * Deletes the current page's bookmark from the "Already saved in" line (`savedPageDeleteButton`).
 * A page saved more than once opens a menu instead, naming each copy by its folder, so the click
 * never picks one for the user. Hidden when the browser manages every copy, as nobody can delete
 * those.
 */
export function DeleteSavedPageButton({ saved, onDelete }: DeleteSavedPageButtonProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const deletable = saved.filter((bookmark) => !bookmark.unmodifiable);
  if (deletable.length === 0) return null;
  const choose = (bookmarks: readonly SavedPageBookmark[]) =>
    onDelete(bookmarks, () => buttonRef.current);
  const label = t('popup_deleteBookmark');
  const button = (
    <Button
      ref={buttonRef}
      variant="ghost"
      size="icon"
      className="size-5 shrink-0 hover:text-destructive-text"
      aria-label={label}
      title={label}
      data-testid="delete-saved-page"
      onClick={saved.length === 1 ? () => choose(deletable) : undefined}
    >
      <Trash2 aria-hidden="true" className="size-3.5" />
    </Button>
  );
  if (saved.length === 1) return button;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={button} />
      <DropdownMenuContent align="end" className="max-w-80">
        {deletable.map((bookmark) => {
          // Never cut short: the end of the path tells the copies apart, and the bookmark's own name
          // tells two in one folder apart.
          const text = [
            folderPathText(bookmark.path),
            getBookmarkDisplayTitle(bookmark.title),
          ].join(FOLDER_PATH_SEPARATOR);
          return (
            <DropdownMenuItem key={bookmark.id} onClick={() => choose([bookmark])}>
              <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
            </DropdownMenuItem>
          );
        })}
        {deletable.length > 1 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive-text" onClick={() => choose(deletable)}>
              {t('bookmarks_deleteItems', String(deletable.length))}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
