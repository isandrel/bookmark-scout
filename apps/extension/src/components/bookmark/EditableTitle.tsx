import { Pencil } from 'lucide-react';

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
  onCommit: (text: string, reason: TitleCommitReason) => void;
  /** Escape: the field closes and the name stays as it was. */
  onCancel: () => void;
};

/**
 * A name shown as text that turns into a field (`TitleField`) on click. The field opens with the
 * cursor at the start, so a long name shows its beginning.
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
  if (editing) {
    return (
      <TitleField
        value={value}
        label={label}
        select="start"
        onCommit={onCommit}
        onCancel={onCancel}
        testId="save-title"
        className="h-5 text-xs"
      />
    );
  }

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
