import { describe, expect, it } from 'vitest';
import {
  expandOnOpenTarget,
  foldersAroundRow,
  initialExpandedFolders,
} from '@/lib/popup-expansion-storage';
import {
  getPopupSections,
  getPopupToolbarButtons,
  POPUP_SECTION_LABEL_KEYS,
  POPUP_SECTIONS,
  POPUP_TOOLBAR_BUTTON_LABEL_KEYS,
  POPUP_TOOLBAR_BUTTONS,
} from '@/lib/popup-layout';
import { popupTreeDensity, popupTreeDensityStyle } from '@/lib/popup-tree-view';
import {
  defaultSettings,
  getSettingScope,
  getSettingsFieldMeta,
  SETTING_NUMBER_BOUNDS,
} from '@/lib/settings-schema';
import type { BookmarkTreeNode } from '@/types';
import enMessages from '../../public/_locales/en/messages.json';
import { readConfigToml } from '../config-files';

describe('popup sections', () => {
  it('default to today’s popup, top to bottom', () => {
    expect(getPopupSections(defaultSettings.popupSections)).toEqual([...POPUP_SECTIONS]);
    expect(getSettingScope('popupSections')).toBe('device');
  });

  it('follow the order set, hide what it leaves out, and always keep the bookmark tree', () => {
    const hideAllBut = (...shown: string[]) =>
      POPUP_SECTIONS.filter((id) => !shown.includes(id)).map((id) => `!${id}`);
    expect(
      getPopupSections([
        'hintBar',
        'recentFolders',
        'tree',
        ...hideAllBut('hintBar', 'recentFolders', 'tree'),
      ]),
    ).toEqual(['hintBar', 'recentFolders', 'tree']);
    // A list that hides the tree still shows it, at the end.
    expect(getPopupSections(['notices', ...hideAllBut('notices')])).toEqual(['notices', 'tree']);
    expect(getPopupSections(hideAllBut())).toEqual(['tree']);
    // A part the list does not name was added since it was saved: it shows, in its place.
    expect(getPopupSections(['tree', ...hideAllBut('tree', 'notices')])).toEqual([
      'tree',
      'notices',
    ]);
    expect(getPopupSections([])).toEqual([...POPUP_SECTIONS]);
  });

  it('name every part and button in English', () => {
    for (const key of [
      ...Object.values(POPUP_SECTION_LABEL_KEYS),
      ...Object.values(POPUP_TOOLBAR_BUTTON_LABEL_KEYS),
    ]) {
      expect(key in enMessages, key).toBe(true);
    }
  });
});

describe('popup toolbar buttons', () => {
  it('default to today’s buttons in today’s order, the Settings, switch, and folders only buttons hidden', () => {
    expect(getPopupToolbarButtons(defaultSettings.popupToolbarButtons)).toEqual(
      POPUP_TOOLBAR_BUTTONS.filter(
        (id) => !['openSettings', 'switchSurface', 'foldersOnly'].includes(id),
      ),
    );
  });

  it('hide the buttons the setting leaves out, the theme button included', () => {
    const hidden = POPUP_TOOLBAR_BUTTONS.filter((id) => !['askAI', 'openManager'].includes(id));
    expect(
      getPopupToolbarButtons(['askAI', 'openManager', ...hidden.map((id) => `!${id}`)]),
    ).toEqual(['askAI', 'openManager']);
    expect(getPopupToolbarButtons(POPUP_TOOLBAR_BUTTONS.map((id) => `!${id}`))).toEqual([]);
    // A button the list does not name was added since it was saved: it shows.
    expect(getPopupToolbarButtons(['!theme'])).toEqual(
      POPUP_TOOLBAR_BUTTONS.filter((id) => id !== 'theme'),
    );
  });
});

describe('tree density', () => {
  it('defaults to comfortable rows and reads each density’s metrics from config', () => {
    expect(defaultSettings.treeDensity).toBe('comfortable');
    const config = readConfigToml('ui/popup-tree-view.toml') as {
      density: Record<'comfortable' | 'compact', { row_height_px: number; indent_px: number }>;
    };
    expect(popupTreeDensity('comfortable')).toEqual(config.density.comfortable);
    expect(popupTreeDensity('compact').row_height_px).toBeLessThan(
      popupTreeDensity('comfortable').row_height_px,
    );
    expect(popupTreeDensityStyle('compact')['--popup-tree-row']).toBe(
      `${config.density.compact.row_height_px}px`,
    );
    expect(getSettingsFieldMeta().treeDensity.options?.map((option) => option.value)).toEqual([
      'comfortable',
      'compact',
    ]);
  });
});

describe('expand on open', () => {
  const tree: BookmarkTreeNode[] = [
    {
      id: '0',
      title: '',
      children: [
        {
          id: '1',
          parentId: '0',
          title: 'Bookmarks bar',
          folderType: 'bookmarks-bar',
          children: [
            {
              id: '10',
              parentId: '1',
              title: 'Work',
              children: [
                { id: '100', parentId: '10', title: 'Docs', children: [] },
                { id: '101', parentId: '10', title: 'Page', url: 'https://example.com/' },
              ],
            },
          ],
        },
        { id: '2', parentId: '0', title: 'Other bookmarks', folderType: 'other', children: [] },
      ],
    },
  ];

  it('opens nothing by default', () => {
    expect(defaultSettings.popupExpandOnOpen).toBe('none');
    expect(initialExpandedFolders('none', tree, { remembered: ['1'] })).toEqual([]);
  });

  it('opens the bookmarks bar, or the remembered folders that still exist', () => {
    expect(initialExpandedFolders('bookmarks_bar', tree, { remembered: [] })).toEqual(['1']);
    expect(initialExpandedFolders('last', tree, { remembered: ['10', 'gone', '2'] })).toEqual([
      '10',
      '2',
    ]);
  });

  it('opens the path to the last saved or chosen folder, and scrolls to it', () => {
    const lastSaved = { remembered: [], lastSavedFolderId: '100' };
    expect(initialExpandedFolders('last_saved', tree, lastSaved)).toEqual(['1', '10', '100']);
    expect(expandOnOpenTarget('last_saved', tree, lastSaved)?.rowId).toBe('100');
    const chosen = { remembered: [], chosenFolderId: '2' };
    expect(initialExpandedFolders('chosen', tree, chosen)).toEqual(['2']);
    expect(expandOnOpenTarget('chosen', tree, chosen)?.rowId).toBe('2');
  });

  it("opens the folders around the current page's bookmark, and scrolls to it", () => {
    const context = { remembered: [], currentPageUrl: 'https://example.com/' };
    expect(initialExpandedFolders('current_page', tree, context)).toEqual(['1', '10']);
    expect(expandOnOpenTarget('current_page', tree, context)?.rowId).toBe('101');
  });

  it('opens nothing when the folder is gone, is a bookmark, or the page is not saved', () => {
    const cases = [
      ['last_saved', { remembered: [], lastSavedFolderId: 'gone' }],
      ['last_saved', { remembered: [] }],
      ['chosen', { remembered: [], chosenFolderId: '101' }],
      ['chosen', { remembered: [], chosenFolderId: '' }],
      ['current_page', { remembered: [], currentPageUrl: 'https://example.org/' }],
      ['current_page', { remembered: [] }],
    ] as const;
    for (const [mode, context] of cases) {
      expect(initialExpandedFolders(mode, tree, context)).toEqual([]);
      expect(expandOnOpenTarget(mode, tree, context)).toBeUndefined();
    }
  });

  it('finds the folders around a row, and nothing for a row not in the tree', () => {
    expect(defaultSettings.popupAfterSave).toBe('stay');
    expect(foldersAroundRow(tree, '101')).toEqual(['1', '10']);
    expect(foldersAroundRow(tree, '10')).toEqual(['1']);
    expect(foldersAroundRow(tree, '2')).toEqual([]);
    expect(foldersAroundRow(tree, 'gone')).toBeUndefined();
  });
});

describe('hover card delay', () => {
  it('sits beside the tooltip delay with its own bounds', () => {
    expect(defaultSettings.hoverCardOpenDelayMs).toBe(600);
    expect(SETTING_NUMBER_BOUNDS.hoverCardOpenDelayMs).toMatchObject({ min: 0, max: 2000 });
  });
});
