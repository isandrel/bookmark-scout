/**
 * Where a page the user saves goes in its folder (New Bookmark Position): the popup and side
 * panel, AI suggestions, quick save and its Move to, the right-click menu, and links dropped on a
 * folder of the tree. Changes that name their own place (imports, restores, moves and pastes in
 * the manager, AI agents) do not use it.
 */

/** The `index` to create or move a saved page with; none adds it after everything else. */
export async function getSavePlacement(): Promise<{ index?: number }> {
  const { savePosition } = await getSettings();
  return savePosition === 'top' ? { index: 0 } : {};
}
