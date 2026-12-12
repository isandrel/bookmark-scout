import { Check, Pencil } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

type EditableTitleProps = {
  /** The name shown, and the field's starting text. */
  value: string;
  editing: boolean;
  /** Accessible name of the button that starts editing and of the field. */
  label: string;
  /** Shown on the edit button, as `aria-keyshortcuts`, when a shortcut starts editing too. */
  keyShortcuts?: string;
  onStartEditing: () => void;
  /** Enter or the check button (`confirm`), or focus leaving the field (`blur`). */
  onCommit: (text: string, reason: SaveTitleCommitReason) => void;
  /** Escape: the field closes and the name stays as it was. */
  onCancel: () => void;
};

/**
 * A name shown as text that turns into a field on click: Enter or the check button keeps the
 * text, Escape puts the name back, and focus leaving the field reports `blur` so the caller
 * decides what that means. Keys typed in the field stay there, so page shortcuts such as `/` do
 * not fire. The field opens with the cursor at the start, so a long name shows its beginning.
 */
export function EditableTitle({
  value,
  editing,
  label,
  keyShortcuts,
  onStartEditing,
  onCommit,
  onCancel,
}: EditableTitleProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(value);
  // Escape and the check button close the field before its blur, which must then do nothing.
  const closingRef = useRef(false);

  useEffect(() => {
    if (!editing) return;
    closingRef.current = false;
    setText(value);
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.setSelectionRange(0, 0);
    input.scrollLeft = 0;
  }, [editing, value]);

  if (!editing) {
    return (
      <button
        type="button"
        data-testid="save-title"
        aria-label={`${label}: ${value}`}
        aria-keyshortcuts={keyShortcuts}
        title={value}
        onClick={onStartEditing}
        className="group/title flex min-w-0 items-center gap-1 rounded-sm text-left text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <span className="min-w-0 truncate">{value}</span>
        <Pencil
          aria-hidden="true"
          className="size-3 shrink-0 opacity-0 group-hover/title:opacity-100 group-focus-visible/title:opacity-100"
        />
      </button>
    );
  }

  const close = (reason: SaveTitleCommitReason | 'cancel') => {
    closingRef.current = true;
    if (reason === 'cancel') onCancel();
    else onCommit(text, reason);
  };

  return (
    <span className="flex min-w-0 flex-1 items-center gap-0.5">
      <input
        ref={inputRef}
        data-testid="save-title-input"
        aria-label={label}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          // Keep the popup's shortcuts out of the field.
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            close('confirm');
          } else if (event.key === 'Escape') {
            event.preventDefault();
            close('cancel');
          }
        }}
        onBlur={() => {
          if (!closingRef.current) close('blur');
        }}
        className="h-5 min-w-0 flex-1 rounded-sm border bg-background px-1 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      />
      <button
        type="button"
        data-testid="save-title-confirm"
        aria-label={t('popup_confirmSaveTitle')}
        title={t('popup_confirmSaveTitle')}
        // Pressed before the field's blur, so the blur does not close it first.
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => close('confirm')}
        className="flex size-5 shrink-0 items-center justify-center rounded-sm hover:bg-muted"
      >
        <Check aria-hidden="true" className="size-3.5" />
      </button>
    </span>
  );
}
