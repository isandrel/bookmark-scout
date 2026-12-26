import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { countFitting, openWhere, placeMenu } from '@/entrypoints/page-bar/bar';
import { setLanguage } from '@/hooks/use-i18n';
import type { PageBarItem } from '@/lib/page-bar-protocol';
import { defaultSettings, isSettingShownWith } from '@/lib/settings-schema';
import { saveSettings } from '@/lib/settings-storage';
import {
  buildPageBarView,
  getPageBarFolderId,
  PAGE_BAR_MAX_ITEMS,
  pageBarOpenTarget,
  readPageBarFolder,
  syncPageBarScript,
} from '@/services/page-bar';
import { installFakePermissions } from '../fake-permissions';

const WEB = ['http://*/*', 'https://*/*'];

beforeEach(() => {
  fakeBrowser.reset();
  setLanguage('en');
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('what fits on the bar', () => {
  it('is everything while there is room, with no room kept for the overflow button', () => {
    expect(countFitting([50, 50, 50], 154, 30, 2)).toBe(3);
    expect(countFitting([], 100, 30, 2)).toBe(0);
  });

  it('keeps room for the overflow button once something does not fit', () => {
    // 154 is needed for all three; at 153, two and the button take 134.
    expect(countFitting([50, 50, 50], 153, 30, 2)).toBe(2);
    expect(countFitting([50, 50, 50], 133, 30, 2)).toBe(1);
    expect(countFitting([50, 50, 50], 20, 30, 2)).toBe(0);
  });
});

describe('where a click opens a bookmark', () => {
  const click = (keys: Partial<Record<'ctrlKey' | 'metaKey' | 'shiftKey', boolean>>, button = 0) =>
    openWhere({ button, ctrlKey: false, metaKey: false, shiftKey: false, ...keys });

  it('is the setting, or what the keys and the middle button do on a link', () => {
    expect(click({})).toBe('setting');
    expect(click({ ctrlKey: true })).toBe('background_tab');
    expect(click({ metaKey: true })).toBe('background_tab');
    expect(click({}, 1)).toBe('background_tab');
    expect(click({ ctrlKey: true, shiftKey: true })).toBe('new_tab');
    expect(click({ shiftKey: true })).toBe('window');
  });

  it('follows Open Bar Bookmarks In only for a plain click', () => {
    expect(pageBarOpenTarget('setting', 'new_tab')).toBe('new_tab');
    expect(pageBarOpenTarget('setting', 'current_tab')).toBe('current_tab');
    expect(pageBarOpenTarget('background_tab', 'current_tab')).toBe('background_tab');
    expect(pageBarOpenTarget('window', 'current_tab')).toBe('window');
  });
});

describe('where a menu goes', () => {
  it('starts at its opener, ends there where it would not fit, and stays in the window', () => {
    expect(placeMenu(100, 180, 200, 1000)).toBe(100);
    expect(placeMenu(900, 980, 200, 1000)).toBe(780);
    // Too wide for either side.
    expect(placeMenu(100, 180, 290, 300)).toBe(6);
    expect(placeMenu(0, 80, 200, 1000)).toBe(4);
  });
});

describe('what the bar shows', () => {
  const node = (id: string, overrides: Record<string, unknown> = {}) =>
    ({ id, title: `Title ${id}`, syncing: false, ...overrides }) as never;
  const noIcon = async () => undefined;

  it('holds bookmarks, folders, and separators, without addresses that run script', async () => {
    vi.spyOn(fakeBrowser.bookmarks, 'getChildren').mockResolvedValue([
      node('1', { url: 'https://a.example/' }),
      node('2'),
      node('3', { type: 'separator', url: 'data:' }),
      node('4', { url: 'javascript:alert(1)' }),
      node('5', { title: ' ', url: 'https://untitled.example/' }),
    ]);
    const icon = 'data:image/png;base64,AAAA';
    const folder = await readPageBarFolder('bar', async (url) =>
      url === 'https://a.example/' ? icon : undefined,
    );
    expect(folder).toEqual({
      id: 'bar',
      hasMore: false,
      items: [
        { kind: 'bookmark', id: '1', title: 'Title 1', url: 'https://a.example/', icon },
        { kind: 'folder', id: '2', title: 'Title 2' },
        { kind: 'separator' },
        {
          kind: 'bookmark',
          id: '5',
          title: 'https://untitled.example/',
          url: 'https://untitled.example/',
        },
      ] satisfies PageBarItem[],
    });
  });

  it('is cut at the most items a page gets, and says so', async () => {
    const children = Array.from({ length: PAGE_BAR_MAX_ITEMS + 1 }, (_, index) =>
      node(String(index)),
    );
    const read = vi.spyOn(fakeBrowser.bookmarks, 'getChildren').mockResolvedValue(children);
    expect(await readPageBarFolder('bar', noIcon)).toMatchObject({ hasMore: true });
    expect((await readPageBarFolder('bar', noIcon)).items).toHaveLength(PAGE_BAR_MAX_ITEMS);
    read.mockResolvedValue(children.slice(1));
    expect(await readPageBarFolder('bar', noIcon)).toMatchObject({ hasMore: false });
  });

  it('is the folder chosen in Folder in the Bar, or the bookmarks bar without it', async () => {
    vi.spyOn(fakeBrowser.bookmarks, 'getTree').mockResolvedValue([
      node('0', { children: [node('1', { parentId: '0', folderType: 'bookmarks-bar' })] }),
    ]);
    vi.spyOn(fakeBrowser.bookmarks, 'get').mockImplementation((async (id: string) => {
      if (id === 'chosen') return [node('chosen')];
      if (id === 'page') return [node('page', { url: 'https://a.example/' })];
      throw new Error("Can't find bookmark for id.");
    }) as never);
    expect(await getPageBarFolderId({ pageBarFolderId: 'chosen' })).toBe('chosen');
    expect(await getPageBarFolderId({ pageBarFolderId: '' })).toBe('1');
    expect(await getPageBarFolderId({ pageBarFolderId: 'deleted' })).toBe('1');
    expect(await getPageBarFolderId({ pageBarFolderId: 'page' })).toBe('1');
  });

  it('follows the settings, in the extension language and its direction', () => {
    const view = buildPageBarView(
      {
        ...defaultSettings,
        language: 'ja',
        theme: 'dark',
        pageBarDisplay: 'hover',
        pageBarPosition: 'bottom',
        pageBarButtonStyle: 'icon',
        pageBarItemWidth: 100,
      },
      { id: 'bar', items: [], hasMore: false },
    );
    expect(view).toMatchObject({
      lang: 'ja',
      dir: 'ltr',
      theme: 'dark',
      display: 'hover',
      position: 'bottom',
      buttonStyle: 'icon',
      itemWidthPx: 100,
    });
  });

  it('is set up in Options only while it is on', () => {
    expect(defaultSettings.pageBarEnabled).toBe(false);
    expect(isSettingShownWith('pageBarPosition', defaultSettings)).toBe(false);
    expect(
      isSettingShownWith('pageBarPosition', { ...defaultSettings, pageBarEnabled: true }),
    ).toBe(true);
  });
});

describe('the script for web pages', () => {
  let scripts: Browser.scripting.RegisteredContentScript[];
  let executed: number[];

  beforeEach(() => {
    scripts = [];
    executed = [];
    const scripting = fakeBrowser.scripting as unknown as Record<string, unknown>;
    scripting.getRegisteredContentScripts = async () => scripts;
    scripting.registerContentScripts = async (added: typeof scripts) => {
      scripts.push(...added);
    };
    scripting.unregisterContentScripts = async () => {
      scripts = [];
    };
    scripting.executeScript = async ({ target }: { target: { tabId: number } }) => {
      executed.push(target.tabId);
    };
    vi.spyOn(fakeBrowser.tabs, 'query').mockResolvedValue([
      { id: 7, url: 'https://open.example/', discarded: false },
      { id: 8, url: 'https://asleep.example/', discarded: true },
      { id: 9, url: 'https://mail.private.example/', discarded: false },
    ] as never);
  });

  it('is not registered while the bar is off, whatever access the browser gave', async () => {
    installFakePermissions({ origins: WEB });
    expect(await syncPageBarScript()).toBe(false);
    expect(scripts).toEqual([]);
    expect(executed).toEqual([]);
  });

  it('is not registered without website access, and is dropped when it is taken back', async () => {
    const permissions = installFakePermissions();
    await saveSettings({ pageBarEnabled: true });
    expect(await syncPageBarScript()).toBe(false);
    expect(scripts).toEqual([]);
    permissions.grant({ origins: WEB });
    expect(await syncPageBarScript()).toBe(true);
    expect(scripts).toHaveLength(1);
    permissions.revoke({ origins: WEB });
    expect(await syncPageBarScript()).toBe(false);
    expect(scripts).toEqual([]);
  });

  it('is registered once, runs in the open pages, and leaves out Never Show on These Sites', async () => {
    installFakePermissions({ origins: WEB });
    await saveSettings({ pageBarEnabled: true, pageBarNeverSites: ['private.example'] });
    expect(await syncPageBarScript()).toBe(true);
    expect(await syncPageBarScript()).toBe(true);
    expect(scripts).toEqual([
      {
        id: 'page-bar',
        js: ['page-bar.js'],
        matches: WEB,
        excludeMatches: ['http://*.private.example/*', 'https://*.private.example/*'],
        runAt: 'document_start',
      },
    ]);
    expect(executed).toEqual([7]);
    // A site taken off the list gets the bar in its open pages too.
    await saveSettings({ pageBarNeverSites: [] });
    await syncPageBarScript();
    expect(scripts[0]).not.toHaveProperty('excludeMatches');
    expect(executed).toEqual([7, 7, 9]);
    await saveSettings({ pageBarEnabled: false });
    expect(await syncPageBarScript()).toBe(false);
    expect(scripts).toEqual([]);
  });
});
