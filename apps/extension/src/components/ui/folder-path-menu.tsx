import type { ReactNode } from 'react';

type FolderPathMenuProps = {
  /** What the button shows: "…" for hidden folders, "+1" for other paths. */
  children: ReactNode;
  /** Accessible name and tooltip of the button. */
  label: string;
  items: readonly { id: string; text: string }[];
  /** Called with the folder of the chosen item. */
  onSelect: (folderId: string) => void;
  className?: string;
  testId?: string;
};

/** The menu of folders a folder path leaves out, for the manager's and the popup's paths. */
export function FolderPathMenu({
  children,
  label,
  items,
  onSelect,
  className,
  testId,
}: FolderPathMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            className={cn('flex shrink-0 items-center', className)}
            aria-label={label}
            title={label}
            data-testid={testId}
          />
        }
      >
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-w-80">
        {items.map((item) => (
          <DropdownMenuItem key={item.id} onClick={() => onSelect(item.id)}>
            {/* Never cut short: the end of a path is what tells it apart. */}
            <span className="min-w-0 [overflow-wrap:anywhere]">{item.text}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
