import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';

const WINDOW_ID = 7;
const stubbed = ['action', 'sidePanel', 'sidebarAction'] as const;

/** The calls each stub got, in order, as `name:argument`. */
let calls: string[];

function stubApis(apis: Partial<Record<(typeof stubbed)[number], object>>) {
  for (const name of stubbed) {
    Object.defineProperty(fakeBrowser, name, { configurable: true, value: apis[name] });
  }
}

const clicks: (() => void)[] = [];
/** Connects a port of this name to the background; the result disconnects it. */
let connectPort: (name: string) => () => void;
const action = {
  openPopup: async () => void calls.push('openPopup'),
  setPopup: async ({ popup }: { popup: string }) => void calls.push(`setPopup:${popup}`),
  onClicked: { addListener: (listener: () => void) => clicks.push(listener) },
};
const chromeApis = {
  action,
  sidePanel: {
    open: async ({ windowId }: { windowId: number }) => void calls.push(`panel:${windowId}`),
    setPanelBehavior: async (behavior: { openPanelOnActionClick: boolean }) =>
      void calls.push(`iconOpensPanel:${behavior.openPanelOnActionClick}`),
  },
};
const firefoxApis = {
  action,
  sidebarAction: {
    open: async () => void calls.push('sidebar'),
    toggle: async () => void calls.push('sidebarToggle'),
  },
};

beforeEach(() => {
  fakeBrowser.reset();
  calls = [];
  clicks.length = 0;
  vi.stubGlobal('window', { close: () => void calls.push('close') });
  vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockImplementation(async (message: unknown) => {
    calls.push(`save:${(message as { updates: { toolbarClick: string } }).updates.toolbarClick}`);
  });
  vi.spyOn(fakeBrowser.runtime.onConnect, 'addListener').mockImplementation((onConnect) => {
    connectPort = (name) => {
      const closed: (() => void)[] = [];
      onConnect({
        name,
        onDisconnect: { addListener: (listener: () => void) => closed.push(listener) },
      } as never);
      return () => {
        for (const listener of closed) listener();
      };
    };
  });
  vi.spyOn(fakeBrowser.runtime, 'connect').mockImplementation(
    ((info: { name: string }) => void calls.push(`connect:${info.name}`)) as never,
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  stubApis({});
});

describe('switching between the popup and the side panel', () => {
  it('opens the panel in the clicked window, then closes the popup', async () => {
    stubApis(chromeApis);
    await switchSurface('popup', WINDOW_ID, false);
    expect(calls).toEqual([`panel:${WINDOW_ID}`, 'close']);
  });

  it('leaves the popup to the background in Chrome, where a closing panel would close it', async () => {
    stubApis(chromeApis);
    await switchSurface('side_panel', WINDOW_ID, true);
    expect(calls).toEqual(['save:popup', 'connect:open-popup-after-panel', 'close']);
  });

  it('opens the popup from the click in Firefox, and gives the icon back to the sidebar', async () => {
    stubApis(firefoxApis);
    await saveSettings({ toolbarClick: 'side_panel' });
    await switchSurface('side_panel', WINDOW_ID, false);
    expect(calls).toEqual(['setPopup:/popup.html', 'openPopup', 'setPopup:', 'close']);
  });

  it('keeps the popup on the icon in Firefox when the switch is remembered', async () => {
    stubApis(firefoxApis);
    await saveSettings({ toolbarClick: 'side_panel' });
    await switchSurface('side_panel', WINDOW_ID, true);
    expect(calls).toEqual([
      'save:popup',
      'setPopup:/popup.html',
      'openPopup',
      'setPopup:/popup.html',
      'close',
    ]);
  });

  it('stays open, with the setting put back, when the other one does not open', async () => {
    stubApis({
      action,
      sidePanel: { open: () => Promise.reject(new Error('No panel here')) },
    });
    await expect(switchSurface('popup', WINDOW_ID, true)).rejects.toThrow('No panel here');
    expect(calls).toEqual(['save:side_panel', 'save:popup']);
  });

  it('offers no switch where the browser cannot open a panel', () => {
    stubApis({ action });
    expect(canOpenSidePanel()).toBe(false);
    stubApis(chromeApis);
    expect(canOpenSidePanel()).toBe(true);
    stubApis(firefoxApis);
    expect(canOpenSidePanel()).toBe(true);
  });
});

describe('what the toolbar icon opens', () => {
  it('starts as the popup, and follows the setting in Chrome', async () => {
    stubApis(chromeApis);
    registerToolbarClick();
    await vi.waitFor(() => expect(calls).toEqual(['iconOpensPanel:false']));
    await saveSettings({ toolbarClick: 'side_panel' });
    await vi.waitFor(() => expect(calls.at(-1)).toBe('iconOpensPanel:true'));
  });

  it('takes the popup off the icon in Firefox, whose click then toggles the sidebar', async () => {
    stubApis(firefoxApis);
    await saveSettings({ toolbarClick: 'side_panel' });
    registerToolbarClick();
    await vi.waitFor(() => expect(calls).toEqual(['setPopup:']));
    for (const click of clicks) click();
    expect(calls.at(-1)).toBe('sidebarToggle');
  });

  it('opens the popup once the panel that asked for it is gone, and for no other port', () => {
    stubApis(chromeApis);
    registerToolbarClick();
    connectPort('ask-ai')();
    const closePanel = connectPort('open-popup-after-panel');
    expect(calls).not.toContain('openPopup');
    closePanel();
    expect(calls.filter((call) => call === 'openPopup')).toHaveLength(1);
  });
});
