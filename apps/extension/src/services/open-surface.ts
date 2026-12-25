/**
 * Opens the extension's own popup or side panel from code. Call these before any `await` in the
 * click or message handler: Chrome and Edge open the side panel only while the user's click still
 * counts, and Firefox before 149 the popup too. They reject when the browser refuses or does not
 * have the API.
 */

/** Opens the toolbar popup in the focused window. */
export async function openExtensionPopup(): Promise<void> {
  await browser.action.openPopup();
}

/**
 * Opens the side panel in the window. Chrome and Edge only; whether a button in a web page can do
 * it is `sidePanelFromPage` in the browser profile.
 */
export async function openSidePanel(windowId: number): Promise<void> {
  await browser.sidePanel.open({ windowId });
}
