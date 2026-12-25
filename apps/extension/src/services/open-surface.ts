/**
 * Opening the popup and the side panel (Firefox's sidebar), switching between them, and what a
 * click on the toolbar icon opens (Options > Behavior > Toolbar icon).
 *
 * Browsers open a panel only for a user's click, and Firefox forgets the click after the first
 * `await`, so callers call these straight from the click's handler, and everything that needs
 * the click happens before anything is awaited. Whether a click on a button in a web page counts
 * is `sidePanelFromPage` in the browser profile.
 */

/** The toolbar popup's page, the manifest's `default_popup`. */
const POPUP_PAGE = '/popup.html';
/** A Chrome or Edge panel connects with this name and closes; the popup opens once it is gone. */
const POPUP_AFTER_PANEL_PORT = 'open-popup-after-panel';

/** The parts of the panel APIs used here, which each browser has only one of. */
type PanelApis = {
  /** Chrome and Edge. */
  sidePanel?: {
    open?: (options: { windowId: number }) => Promise<void>;
    setPanelBehavior?: (behavior: { openPanelOnActionClick: boolean }) => Promise<void>;
  };
  /** Firefox. */
  sidebarAction?: { open: () => Promise<void>; toggle: () => Promise<void> };
};

const panelApis = () => browser as unknown as PanelApis;

/** Whether this browser lets the extension open its side panel. */
export function canOpenSidePanel(): boolean {
  const { sidePanel, sidebarAction } = panelApis();
  return typeof (sidePanel?.open ?? sidebarAction?.open) === 'function';
}

/** Opens the side panel in `windowId`; Firefox opens its sidebar in the window that was clicked. */
export async function openSidePanel(windowId: number): Promise<void> {
  const { sidePanel, sidebarAction } = panelApis();
  if (sidePanel?.open) return sidePanel.open({ windowId });
  if (sidebarAction) return sidebarAction.open();
  throw new Error('This browser has no side panel');
}

/**
 * Opens the toolbar popup in the current window, also while the toolbar icon opens the panel.
 * `iconOpens` is what the icon opens afterwards; the stored setting when left out.
 */
export async function openExtensionPopup(iconOpens?: Surface): Promise<void> {
  if (!panelApis().sidebarAction) return browser.action.openPopup();
  // Firefox has a popup to open only while one is set (`applyToolbarClick`). Not awaited: the
  // calls reach the browser in order, and older versions open a popup only within the click.
  void browser.action.setPopup({ popup: POPUP_PAGE });
  try {
    await browser.action.openPopup();
  } finally {
    await applyToolbarClick(iconOpens ?? (await getSettings()).toolbarClick);
  }
}

/** Makes a click on the toolbar icon open `surface`. */
async function applyToolbarClick(surface: Surface): Promise<void> {
  const { sidePanel, sidebarAction } = panelApis();
  const opensPanel = surface === 'side_panel';
  if (sidebarAction) {
    // Without a popup, Firefox reports the click instead (`registerToolbarClick`).
    await browser.action.setPopup({ popup: opensPanel ? '' : POPUP_PAGE });
    return;
  }
  // The popup stays set in Chrome and Edge, so the extension can still open it itself.
  await sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: opensPanel });
}

/** Background: keeps the toolbar icon opening what Options says. Call once, at startup. */
export function registerToolbarClick(): void {
  const apply = (surface: Surface) => {
    applyToolbarClick(surface).catch((error) => {
      console.error('[Background] Failed to set what the toolbar icon opens:', error);
    });
  };
  const { sidebarAction } = panelApis();
  // Fires only while no popup is set; the sidebar opens only inside this handler.
  if (sidebarAction) browser.action.onClicked.addListener(() => void sidebarAction.toggle());
  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== POPUP_AFTER_PANEL_PORT) return;
    port.onDisconnect.addListener(() => {
      openExtensionPopup().catch((error) => {
        console.error('[Background] Failed to open the popup after the side panel:', error);
      });
    });
  });
  subscribeToSettings((settings) => apply(settings.toolbarClick));
  void getSettings().then((settings) => apply(settings.toolbarClick));
}

/**
 * Opens the other surface and closes this one, from a click in `from` in window `windowId`.
 * With `remember`, the toolbar icon opens the other one from now on. Throws, and leaves this
 * surface open, when the browser does not open the other.
 */
export async function switchSurface(
  from: Surface,
  windowId: number,
  remember: boolean,
): Promise<void> {
  const to: Surface = from === 'popup' ? 'side_panel' : 'popup';
  // Handed over first: the popup can close as soon as the panel takes its focus.
  if (remember) saveSettingsFromClosingPage({ toolbarClick: to });
  try {
    if (to === 'side_panel') await openSidePanel(windowId);
    else if (panelApis().sidebarAction) await openExtensionPopup(remember ? to : undefined);
    // In Chrome and Edge a closing panel takes an open popup with it, so the background opens the
    // popup after. Firefox before 149 opens one only from this click.
    else browser.runtime.connect({ name: POPUP_AFTER_PANEL_PORT });
  } catch (error) {
    if (remember) saveSettingsFromClosingPage({ toolbarClick: from });
    throw error;
  }
  window.close();
}
