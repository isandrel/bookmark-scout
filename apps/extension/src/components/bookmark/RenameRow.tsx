import { Folder } from 'lucide-react';
import type { BookmarkTreeNode } from '@/types';

/**
 * A bookmark or folder row of the popup tree while Rename is on: its icon and a field with its
 * name, selected, as tall as the row it replaces. Render it inside a `PopupTreeProvider`.
 */
export function RenameRow({ node }: { node: BookmarkTreeNode }) {
  const { favicon, onRenameEnd } = usePopupTree();
  const isFolder = node.children !== undefined;
  return (
    <div
      data-slot="rename-row"
      className="flex min-h-(--popup-tree-row) items-center rounded-md bg-accent px-2"
    >
      {/* Empty chevron slot, so the icon stays where the row had it. */}
      <span aria-hidden="true" className="mr-1 size-4 shrink-0" />
      {isFolder ? (
        <Folder aria-hidden="true" className="mr-2 size-4 shrink-0 text-primary" />
      ) : favicon.show ? (
        <SiteIcon url={node.url ?? ''} size={favicon.size} className="mr-2 shrink-0 rounded-sm" />
      ) : null}
      <TitleField
        value={node.title}
        label={t('savedSearches_renameLabel', getBookmarkDisplayTitle(node.title))}
        select="all"
        onCommit={(text, reason) => onRenameEnd(node, { text, reason })}
        onCancel={() => onRenameEnd(node, null)}
        testId="row-rename"
        className="h-(--popup-tree-button) text-sm"
      />
    </div>
  );
}
