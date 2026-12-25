import { Check } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

/** How an edit of a name ended: Enter or the check button, or focus leaving the field. */
export type TitleCommitReason = 'confirm' | 'blur';

type TitleFieldProps = {
  /** The field's starting text. */
  value: string;
  /** Accessible name of the field. */
  label: string;
  /** What is selected when the field opens: nothing, the cursor at the start, or the whole name. */
  select: 'start' | 'all';
  /** Enter or the check button (`confirm`), or focus leaving the field (`blur`). */
  onCommit: (text: string, reason: TitleCommitReason) => void;
  /** Escape: the name stays as it was. */
  onCancel: () => void;
  /** The field's test id; its check button's ends in `-confirm`, this one in `-input`. */
  testId: string;
  /** Height and text size of the field, to fit the line it is on. */
  className: string;
};

/**
 * A focused field for a name, with a check button: Enter or the button keeps the text, Escape
 * cancels, and focus leaving the field reports `blur` so the caller decides what that means. Keys
 * typed in the field stay there, so page shortcuts such as `/` do not fire. Render it only while
 * the name is edited.
 */
export function TitleField({
  value,
  label,
  select,
  onCommit,
  onCancel,
  testId,
  className,
}: TitleFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(value);
  // Escape and the check button close the field before its blur, which must then do nothing.
  const closingRef = useRef(false);

  useEffect(() => {
    closingRef.current = false;
    setText(value);
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.setSelectionRange(0, select === 'all' ? value.length : 0);
    input.scrollLeft = 0;
  }, [select, value]);

  const close = (reason: TitleCommitReason | 'cancel') => {
    if (closingRef.current) return;
    closingRef.current = true;
    if (reason === 'cancel') onCancel();
    else onCommit(text, reason);
  };

  return (
    <span className="flex min-w-0 flex-1 items-center gap-0.5">
      <input
        ref={inputRef}
        data-testid={`${testId}-input`}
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
        onBlur={() => close('blur')}
        className={cn(
          'min-w-0 flex-1 rounded-sm border bg-background px-1 text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
          className,
        )}
      />
      <button
        type="button"
        data-testid={`${testId}-confirm`}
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
