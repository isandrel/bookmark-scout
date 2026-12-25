/**
 * The app's tooltip around a folder chip, whose name alone does not say where the folder is. It
 * opens after the Tooltip Delay setting, and at once on keyboard focus, which a native `title`
 * never does. The path is also the chip's description, so screen readers get it without the
 * tooltip.
 */
import type { ReactElement } from 'react';

type FolderPathTooltipProps = {
  /** The folder's full path, or a sentence with it. */
  text: string;
  /** The chip: a button that takes the trigger's props. */
  children: ReactElement<Record<string, unknown>>;
};

export function FolderPathTooltip({ text, children }: FolderPathTooltipProps) {
  return (
    <Tooltip>
      <TooltipTrigger aria-description={text} render={children} />
      <TooltipContent className="max-w-(--available-width) text-xs">{text}</TooltipContent>
    </Tooltip>
  );
}
