import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { setLanguage } from '@/hooks/use-i18n';
import { clearCovers, getCoverInfos } from '@/lib/cover-store';
import { quickSaveActionSchema } from '@/lib/quick-save-validation';
import { addRecentFolder } from '@/lib/recent-folders-storage';
import { defaultSettings, getSettingsFieldMeta, type Settings } from '@/lib/settings-schema';
import { saveSettings } from '@/lib/settings-storage';
import { fetchBookmarkTree } from '@/services/bookmarks';
import {
  buildQuickSaveView,
  handleQuickSaveAction,
  moveQuickSave,
  type QuickSaveRecord,
  quickSaveActions,
  quickSaveRecordValue,
  runQuickSave,
  undoQuickSave,
} from '@/services/quick-save';
import { chooseQuickSaveTarget } from '@/services/quick-save-target';
import { type FakeBookmarks, installFakeBookmarks } from '../fake-bookmarks';
import { auditRecords, resetAuditDatabase } from './audit-helpers';
import { pngDataUrl } from './png-header';
import { readStoredData, STORAGE_ITEMS } from './storage-helpers';

let bookmarks: FakeBookmarks;

const tab = (url: string, title: string) =>
  ({ id: 7, index: 0, windowId: 1, url, title, active: true }) as Browser.tabs.Tab;

const settings = (overrides: Partial<Settings> = {}): Settings => ({
  ...defaultSettings,
  language: 'en',
  ...overrides,
});

beforeEach(async () => {
  fakeBrowser.reset();
  vi.restoreAllMocks();
  bookmarks = installFakeBookmarks([
    { id: 'bar', title: 'Bookmarks Bar' },
    { id: 'other', title: 'Other Bookmarks' },
    { id: 'dev', parentId: 'bar', title: 'Dev' },
    { id: 'react', parentId: 'dev', title: 'React' },
    { id: 'r1', parentId: 'react', title: 'Hooks reference', url: 'https://react.dev/reference' },
    { id: 'cooking', parentId: 'bar', title: 'Cooking' },
    { id: 'c1', parentId: 'cooking', title: 'Pasta recipe', url: 'https://food.example/pasta' },
    { id: 'reading', parentId: 'other', title: 'Reading' },
  ]);
  await saveSettings({ language: 'en' });
  setLanguage('en');
});

describe('chooseQuickSaveTarget', () => {
  it('each strategy picks its own folder and offers ranked, then recent, alternatives', async () => {
    const tree = await fetchBookmarkTree();
    const input = {
      fixedFolderId: 'reading',
      recentFolderIds: ['cooking', 'reading'],
      ranked: [
        { id: 'react', score: 5 },
        { id: 'dev', score: 3 },
      ],
      minScore: 2,
      alternatives: 3,
      recentAlternatives: 1,
    };
    const pick = (strategy: Settings['quickSaveFolderStrategy']) => {
      const target = chooseQuickSaveTarget(tree, { ...input, strategy });
      return [target?.folder.id, target?.fallback, target?.alternatives.map((folder) => folder.id)];
    };
    // Matches first; a recent folder only fills in, and only `recentAlternatives` of them.
    expect(pick('best_match')).toEqual(['react', undefined, ['dev', 'cooking']]);
    expect(pick('last_used')).toEqual(['cooking', undefined, ['react', 'dev', 'reading']]);
    expect(pick('fixed')).toEqual(['reading', undefined, ['react', 'dev', 'cooking']]);
    expect(chooseQuickSaveTarget(tree, { ...input, strategy: 'best_match' })?.folder.path).toEqual([
      'Bookmarks Bar',
      'Dev',
      'React',
    ]);
  });

  it('falls back to the last used folder, then the bookmarks bar, when nothing matches', async () => {
    const tree = await fetchBookmarkTree();
    const base = {
      fixedFolderId: '',
      ranked: [],
      minScore: 2,
      alternatives: 2,
      recentAlternatives: 2,
    };
    expect(
      chooseQuickSaveTarget(tree, {
        ...base,
        strategy: 'best_match',
        recentFolderIds: ['cooking'],
      }),
    ).toMatchObject({ folder: { id: 'cooking' }, fallback: 'noMatch' });
    expect(
      chooseQuickSaveTarget(tree, { ...base, strategy: 'best_match', recentFolderIds: ['gone'] }),
    ).toMatchObject({ folder: { id: 'bar' }, fallback: 'noMatch' });
    // A weak match is offered as an alternative but not chosen.
    const weak = chooseQuickSaveTarget(tree, {
      ...base,
      strategy: 'best_match',
      ranked: [{ id: 'react', score: 1 }],
      recentFolderIds: ['cooking'],
    });
    expect(weak).toMatchObject({ folder: { id: 'cooking' }, fallback: 'noMatch' });
    expect(weak?.alternatives.map((folder) => folder.id)).toEqual(['react']);
    // A first save with "last used" simply goes to the bookmarks bar.
    const first = chooseQuickSaveTarget(tree, {
      ...base,
      strategy: 'last_used',
      recentFolderIds: [],
    });
    expect(first?.folder.id).toBe('bar');
    expect(first?.fallback).toBeUndefined();
  });

  it('a chosen folder that no longer exists falls back and says so', async () => {
    const tree = await fetchBookmarkTree();
    const target = chooseQuickSaveTarget(tree, {
      strategy: 'fixed',
      fixedFolderId: 'deleted-folder',
      recentFolderIds: ['reading'],
      ranked: [],
      minScore: 2,
      alternatives: 2,
      recentAlternatives: 1,
    });
    expect(target).toMatchObject({ folder: { id: 'reading' }, fallback: 'fixedMissing' });
    const view = buildQuickSaveView(
      {
        id: 'x',
        mode: 'local',
        status: 'saved',
        at: 0,
        delivery: 'page',
        page: { title: 'T', url: 'https://e.example/' },
        bookmarkId: 'b',
        folderId: 'reading',
        path: ['Other Bookmarks', 'Reading'],
        createdFolderIds: [],
        origin: { kind: 'created' },
        alternatives: [],
        fallback: 'fixedMissing',
      },
      settings(),
    );
    expect(view.title).toBe('Saved to Reading');
    expect(view.detail).toBe('Other Bookmarks / Reading');
    expect(view.note).toBe(
      'Your quick save folder no longer exists, so the page went to your last used folder or the bookmarks bar.',
    );
  });

  it('never targets the folder that already holds the page', async () => {
    const tree = await fetchBookmarkTree();
    const target = chooseQuickSaveTarget(tree, {
      strategy: 'best_match',
      fixedFolderId: '',
      recentFolderIds: ['react'],
      ranked: [
        { id: 'react', score: 5 },
        { id: 'dev', score: 3 },
      ],
      minScore: 2,
      alternatives: 3,
      recentAlternatives: 1,
      excludeIds: new Set(['react']),
    });
    expect(target?.folder.id).toBe('dev');
    expect(target?.alternatives.map((folder) => folder.id)).not.toContain('react');
  });
});

describe('runQuickSave', () => {
  it('saves to the best matching folder, tracks it as recent, and offers others', async () => {
    const record = await runQuickSave(
      'quick-save',
      tab('https://react.dev/learn', 'Quick Start – React'),
    );
    expect(record).toMatchObject({
      status: 'saved',
      folderId: 'react',
      path: ['Bookmarks Bar', 'Dev', 'React'],
    });
    const saved = bookmarks.get(record.bookmarkId ?? '');
    expect(saved).toMatchObject({
      parentId: 'react',
      title: 'Quick Start – React',
      url: 'https://react.dev/learn',
    });
    const recent = await readStoredData(STORAGE_ITEMS.recentFolders);
    expect((recent as { id: string }[])[0].id).toBe('react');
    // Kept for Undo after the worker restarts; the page could not show it here, so the popup does.
    expect(await quickSaveRecordValue.get()).toMatchObject({ id: record.id, delivery: 'popup' });
  });

  it('closes the notification and offers as many folders as the quick save settings say', async () => {
    // A fixed folder unrelated to the page, so every matching folder is an alternative.
    const fixed = { quickSaveFolderStrategy: 'fixed', quickSaveFixedFolder: 'reading' } as const;
    const page = tab('https://react.dev/learn', 'Quick Start – React Dev');
    await saveSettings({ language: 'en', ...fixed });
    const many = await runQuickSave('quick-save', page);
    expect(many.alternatives.length).toBeGreaterThan(1);

    await saveSettings({ language: 'en', ...fixed, quickSaveAlternatives: 1 });
    const one = await runQuickSave('quick-save', page);
    expect(one.alternatives).toHaveLength(1);

    const custom = settings({ quickSaveNotificationMs: 5000 });
    expect(buildQuickSaveView(one, custom).autoDismissMs).toBe(5000);
    expect(buildQuickSaveView(one, settings()).autoDismissMs).toBe(
      defaultSettings.quickSaveNotificationMs,
    );
  });

  it('does not save a page twice: it reports where the page already is', async () => {
    const before = bookmarks.childIds('cooking').length;
    const record = await runQuickSave('quick-save', tab('https://food.example/pasta', 'Pasta'));
    expect(record).toMatchObject({
      status: 'duplicate',
      bookmarkId: 'c1',
      folderId: 'cooking',
      origin: { kind: 'existing', parentId: 'cooking' },
    });
    expect(bookmarks.childIds('cooking')).toHaveLength(before);
    expect(record.alternatives.map((alternative) => alternative.folderId)).not.toContain('cooking');
    expect(buildQuickSaveView(record, settings()).title).toBe('Already in Cooking');
  });

  it('offers recent folders unrelated to the page only to fill in, and few of them', async () => {
    await addRecentFolder('reading', 'Reading');
    await addRecentFolder('cooking', 'Cooking');
    const record = await runQuickSave('quick-save', tab('https://react.dev/learn', 'React'));
    expect(record.folderId).toBe('react');
    // Nothing else matches the page: one recent folder (config/ui/quick-save.toml), not all.
    expect(record.alternatives.map((alternative) => alternative.folderId)).toEqual(['cooking']);
  });

  it('uses the last used folder and the chosen folder when the setting says so', async () => {
    await addRecentFolder('reading', 'Reading');
    await saveSettings({ quickSaveFolderStrategy: 'last_used' });
    const lastUsed = await runQuickSave('quick-save', tab('https://react.dev/a', 'React A'));
    expect(lastUsed.folderId).toBe('reading');
    // The other folders offered are the ones matching the page, whatever the strategy.
    expect(lastUsed.alternatives[0]?.folderId).toBe('react');

    await saveSettings({ quickSaveFolderStrategy: 'fixed', quickSaveFixedFolder: 'cooking' });
    const fixed = await runQuickSave('quick-save', tab('https://react.dev/b', 'React B'));
    expect(fixed.folderId).toBe('cooking');
  });

  it('saves at the top of the folder when New Bookmark Position says so', async () => {
    await saveSettings({ language: 'en', savePosition: 'top' });
    const record = await runQuickSave(
      'quick-save',
      tab('https://react.dev/learn', 'React hooks guide'),
    );
    expect(record).toMatchObject({ status: 'saved', folderId: 'react' });
    expect(bookmarks.childIds('react')).toEqual([record.bookmarkId, 'r1']);

    const cooking = record.alternatives.findIndex((choice) => choice.folderId === 'cooking');
    const moved = await moveQuickSave(
      cooking < 0
        ? { ...record, alternatives: [{ folderId: 'cooking', path: ['Cooking'] }] }
        : record,
      Math.max(cooking, 0),
    );
    expect(bookmarks.childIds('cooking')).toEqual([moved.bookmarkId, 'c1']);
  });

  it('refuses AI quick save while AI is off, offering the AI settings', async () => {
    const record = await runQuickSave('ai-quick-save', tab('https://react.dev/c', 'React C'));
    expect(record).toMatchObject({ status: 'failed', failure: 'aiUnavailable' });
    expect(bookmarks.writes.filter((write) => write.startsWith('create'))).toEqual([]);
    const view = buildQuickSaveView(record, settings());
    expect(view.title).toBe('AI quick save is not set up');
    expect(view.actions).toEqual([
      { id: 'openAISettings', label: 'Open AI settings', primary: true },
      { id: 'saveWithoutAI', label: 'Save without AI' },
    ]);
  });

  it('reports a tab without a page instead of saving', async () => {
    const record = await runQuickSave('quick-save', { id: 3, index: 0 } as Browser.tabs.Tab);
    expect(record).toMatchObject({ status: 'failed', failure: 'noPage' });
  });
});

describe('undo and move', () => {
  const aiRecord = (overrides: Partial<QuickSaveRecord> = {}): QuickSaveRecord => ({
    id: 'q1',
    mode: 'ai',
    status: 'saved',
    at: Date.now(),
    tabId: 7,
    delivery: 'page',
    page: { title: 'Article', url: 'https://news.example/a' },
    path: [],
    createdFolderIds: [],
    origin: { kind: 'created' },
    alternatives: [],
    ...overrides,
  });

  it('undo removes the bookmark and the folders this save created', async () => {
    const news = await fakeBrowser.bookmarks.create({ parentId: 'bar', title: 'News' });
    const world = await fakeBrowser.bookmarks.create({ parentId: news.id, title: 'World' });
    const saved = await fakeBrowser.bookmarks.create({
      parentId: world.id,
      title: 'Article',
      url: 'https://news.example/a',
    });
    const record = aiRecord({
      bookmarkId: saved.id,
      folderId: world.id,
      path: ['Bookmarks Bar', 'News', 'World'],
      createdFolderIds: [news.id, world.id],
    });
    const undone = await undoQuickSave(record);
    expect(undone.status).toBe('removed');
    expect(bookmarks.get(saved.id)).toBeUndefined();
    expect(bookmarks.get(world.id)).toBeUndefined();
    expect(bookmarks.get(news.id)).toBeUndefined();
    expect(buildQuickSaveView(undone, settings()).title).toBe('Bookmark removed');
  });

  it('undo keeps a created folder the user has put something else in', async () => {
    const news = await fakeBrowser.bookmarks.create({ parentId: 'bar', title: 'News' });
    const saved = await fakeBrowser.bookmarks.create({
      parentId: news.id,
      title: 'Article',
      url: 'https://news.example/a',
    });
    await fakeBrowser.bookmarks.create({
      parentId: news.id,
      title: 'Other',
      url: 'https://news.example/b',
    });
    await undoQuickSave(
      aiRecord({
        bookmarkId: saved.id,
        folderId: news.id,
        path: ['News'],
        createdFolderIds: [news.id],
      }),
    );
    expect(bookmarks.get(saved.id)).toBeUndefined();
    expect(bookmarks.get(news.id)).toBeDefined();
  });

  it('moving to an AI suggestion creates its folders and removes the empty ones it left', async () => {
    const news = await fakeBrowser.bookmarks.create({ parentId: 'bar', title: 'News' });
    const saved = await fakeBrowser.bookmarks.create({
      parentId: news.id,
      title: 'Article',
      url: 'https://news.example/a',
    });
    const record = aiRecord({
      bookmarkId: saved.id,
      folderId: news.id,
      path: ['Bookmarks Bar', 'News'],
      createdFolderIds: [news.id],
      recommendation: {
        type: 'new',
        folderPath: 'News',
        parentPath: '',
        confidence: 0.9,
        reason: 'r',
      },
      alternatives: [
        {
          path: ['Bookmarks Bar', 'Dev', 'Tools'],
          recommendation: {
            type: 'new',
            folderPath: 'Dev/Tools',
            parentPath: '',
            confidence: 0.8,
            reason: 'r',
          },
        },
      ],
    });
    const moved = await moveQuickSave(record, 0);
    const tools = bookmarks
      .childIds('dev')
      .map((id) => bookmarks.get(id))
      .find((node) => node?.title === 'Tools');
    expect(tools).toBeDefined();
    expect(bookmarks.get(saved.id)?.parentId).toBe(tools?.id);
    expect(bookmarks.get(news.id)).toBeUndefined();
    expect(moved).toMatchObject({
      status: 'saved',
      folderId: tools?.id,
      createdFolderIds: [tools?.id],
    });
    // The folder it left is offered again, as the suggestion that recreates it.
    expect(moved.alternatives[0]).toMatchObject({
      path: ['Bookmarks Bar', 'News'],
      recommendation: { folderPath: 'News' },
    });
    expect(moved.alternatives[0].folderId).toBeUndefined();

    // Undo after the move removes the bookmark and the folder the move created.
    const undone = await undoQuickSave(moved);
    expect(undone.status).toBe('removed');
    expect(bookmarks.get(tools?.id ?? '')).toBeUndefined();
  });

  it('moving a page that was already saved can be undone back to where it was', async () => {
    const record = aiRecord({
      mode: 'local',
      status: 'duplicate',
      bookmarkId: 'c1',
      folderId: 'cooking',
      path: ['Bookmarks Bar', 'Cooking'],
      origin: {
        kind: 'existing',
        parentId: 'cooking',
        index: 0,
        path: ['Bookmarks Bar', 'Cooking'],
      },
      alternatives: [{ path: ['Other Bookmarks', 'Reading'], folderId: 'reading' }],
    });
    const moved = await moveQuickSave(record, 0);
    expect(bookmarks.get('c1')?.parentId).toBe('reading');
    expect(buildQuickSaveView(moved, settings()).actions.map((action) => action.id)).toEqual([
      'undo',
    ]);
    const back = await undoQuickSave(moved);
    expect(bookmarks.get('c1')?.parentId).toBe('cooking');
    expect(back).toMatchObject({ status: 'duplicate', folderId: 'cooking' });
  });
});

describe('quick save messages', () => {
  it('accept only well-formed actions', () => {
    const ok = { type: 'quick-save/action', id: 'q1', action: 'move', index: 1 };
    expect(quickSaveActionSchema.safeParse(ok).success).toBe(true);
    for (const bad of [
      { ...ok, index: -1 },
      { ...ok, index: 1.5 },
      { ...ok, extra: true },
      { ...ok, action: 'delete' },
      { type: 'quick-save/action', id: '', action: 'undo' },
      { type: 'other', id: 'q1', action: 'undo' },
      'undo',
      null,
    ]) {
      expect(quickSaveActionSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('ignore other messages, stale notifications, and other tabs', async () => {
    const record = await runQuickSave('quick-save', tab('https://react.dev/learn', 'Quick Start'));
    const self = { id: fakeBrowser.runtime.id };
    expect(await handleQuickSaveAction({ type: 'something-else' }, self)).toBeNull();
    const undo = { type: 'quick-save/action', id: record.id, action: 'undo' };
    // A notification in another tab, a stale id, and another extension change nothing.
    expect(await handleQuickSaveAction(undo, { ...self, tab: { ...tab('', ''), id: 99 } })).toEqual(
      { view: null },
    );
    expect(
      (await handleQuickSaveAction({ ...undo, id: 'old' }, { ...self, tab: tab('', '') }))?.view
        ?.status,
    ).toBe('expired');
    expect(
      await handleQuickSaveAction(undo, { id: 'another-extension', tab: tab('', '') }),
    ).toEqual({ view: null });
    expect(bookmarks.get(record.bookmarkId ?? '')).toBeDefined();

    // Its own tab's notification can undo it.
    const response = await handleQuickSaveAction(undo, { ...self, tab: tab('', '') });
    expect(response?.view?.title).toBe('Bookmark removed');
    expect(bookmarks.get(record.bookmarkId ?? '')).toBeUndefined();
  });

  it('an older notification says a newer quick save replaced it and changes nothing', async () => {
    const first = await runQuickSave('quick-save', tab('https://react.dev/first', 'React first'));
    const second = await runQuickSave('quick-save', {
      ...tab('https://react.dev/second', 'React second'),
      id: 8,
    });
    const self = { id: fakeBrowser.runtime.id, tab: tab('', '') };
    const response = await handleQuickSaveAction(
      { type: 'quick-save/action', id: first.id, action: 'undo' },
      self,
    );
    expect(response?.view).toMatchObject({
      id: first.id,
      status: 'expired',
      title: 'A newer quick save replaced this one',
      note: 'Undo and Move to work on the latest quick save only. Change this bookmark in the bookmark manager.',
      actions: [],
      alternatives: [],
    });
    expect(bookmarks.get(first.bookmarkId ?? '')).toBeDefined();
    expect(bookmarks.get(second.bookmarkId ?? '')).toBeDefined();
    expect((await quickSaveRecordValue.get())?.id).toBe(second.id);
    // Closing it is quiet, and the popup (no tab) never gets the message.
    expect(
      await handleQuickSaveAction(
        { type: 'quick-save/action', id: first.id, action: 'dismiss' },
        self,
      ),
    ).toEqual({ view: null });
    expect(
      await handleQuickSaveAction(
        { type: 'quick-save/action', id: first.id, action: 'undo' },
        { id: fakeBrowser.runtime.id, url: fakeBrowser.runtime.getURL('/popup.html') },
      ),
    ).toEqual({ view: null });
  });
});

describe('a failed AI quick save', () => {
  const failed = (overrides: Partial<QuickSaveRecord> = {}): QuickSaveRecord => ({
    id: 'q-failed',
    mode: 'ai',
    status: 'failed',
    failure: 'aiFailed',
    error: 'The provider answered with HTTP 400.',
    at: Date.now(),
    tabId: 7,
    documentToken: 'doc-1',
    delivery: 'page',
    page: { title: 'Quick Start – React', url: 'https://react.dev/learn' },
    path: [],
    createdFolderIds: [],
    origin: { kind: 'created' },
    alternatives: [],
    ...overrides,
  });

  it('offers Retry and Save without AI, and only for a page that failed with AI', () => {
    const labels = (record: QuickSaveRecord) =>
      quickSaveActions(record, settings()).map(({ id, primary }) => (primary ? `${id}*` : id));
    expect(labels(failed())).toEqual(['retry*', 'saveWithoutAI']);
    expect(labels(failed({ failure: 'saveFailed' }))).toEqual(['retry*', 'saveWithoutAI']);
    expect(labels(failed({ failure: 'aiUnavailable' }))).toEqual([
      'openAISettings*',
      'saveWithoutAI',
    ]);
    // Without AI there is nothing to retry differently, and without a page nothing to save.
    expect(labels(failed({ mode: 'local', failure: 'saveFailed' }))).toEqual([]);
    expect(labels(failed({ failure: 'noPage', page: { title: '', url: '' } }))).toEqual([]);
    expect(labels(failed({ status: 'saved', bookmarkId: 'b1', failure: undefined }))).toEqual([
      'undo',
    ]);
    expect(buildQuickSaveView(failed(), settings()).actions.map(({ label }) => label)).toEqual([
      'Retry',
      'Save without AI',
    ]);
  });

  it('Save without AI saves the same page with the Quick save setting, in place', async () => {
    await quickSaveRecordValue.update(() => failed());
    const self = { id: fakeBrowser.runtime.id, tab: tab('', '') };
    const response = await handleQuickSaveAction(
      { type: 'quick-save/action', id: 'q-failed', action: 'saveWithoutAI' },
      self,
    );
    expect(response?.view).toMatchObject({ id: 'q-failed', title: 'Saved to React' });
    const stored = await quickSaveRecordValue.get();
    expect(stored).toMatchObject({
      id: 'q-failed',
      mode: 'local',
      status: 'saved',
      folderId: 'react',
      page: { url: 'https://react.dev/learn' },
    });
    expect(bookmarks.get(stored?.bookmarkId ?? '')).toMatchObject({
      parentId: 'react',
      url: 'https://react.dev/learn',
    });
  });

  it('Retry asks AI again for the same page', async () => {
    await quickSaveRecordValue.update(() => failed());
    const response = await handleQuickSaveAction(
      { type: 'quick-save/action', id: 'q-failed', action: 'retry' },
      { id: fakeBrowser.runtime.id, tab: tab('', '') },
    );
    // AI is off in these tests, so the retry ends where AI starts: not set up.
    expect(response?.view).toMatchObject({ id: 'q-failed', title: 'AI quick save is not set up' });
    expect(await quickSaveRecordValue.get()).toMatchObject({
      id: 'q-failed',
      mode: 'ai',
      failure: 'aiUnavailable',
    });
    expect(bookmarks.writes.filter((write) => write.startsWith('create'))).toEqual([]);
  });

  it('does nothing for a quick save that did not fail', async () => {
    await quickSaveRecordValue.update(() =>
      failed({ status: 'saved', failure: undefined, bookmarkId: 'r1', folderId: 'react' }),
    );
    await handleQuickSaveAction(
      { type: 'quick-save/action', id: 'q-failed', action: 'saveWithoutAI' },
      { id: fakeBrowser.runtime.id, tab: tab('', '') },
    );
    expect(bookmarks.writes.filter((write) => write.startsWith('create'))).toEqual([]);
  });
});

describe('the notification view', () => {
  it('takes its direction from the app language, never from the page', async () => {
    const record = await runQuickSave('quick-save', tab('https://react.dev/learn', 'Quick Start'));
    expect(buildQuickSaveView(record, settings()).dir).toBe('ltr');
    expect(buildQuickSaveView(record, settings({ language: 'ja' }))).toMatchObject({
      lang: 'ja',
      dir: 'ltr',
    });
  });
});

describe('the Open button in the notification', () => {
  const saved = (overrides: Partial<QuickSaveRecord> = {}): QuickSaveRecord => ({
    id: 'q-open',
    mode: 'local',
    status: 'saved',
    at: Date.now(),
    tabId: 7,
    delivery: 'page',
    page: { title: 'Pasta recipe', url: 'https://food.example/pasta' },
    bookmarkId: 'c1',
    folderId: 'cooking',
    path: ['Bookmarks Bar', 'Cooking'],
    createdFolderIds: [],
    origin: { kind: 'created' },
    alternatives: [],
    ...overrides,
  });
  const actionIds = (record: QuickSaveRecord, overrides: Partial<Settings> = {}) =>
    quickSaveActions(record, settings(overrides)).map(({ id }) => id);
  const press = (action: string) =>
    handleQuickSaveAction(
      { type: 'quick-save/action', id: 'q-open', action },
      { id: fakeBrowser.runtime.id, tab: tab('https://food.example/pasta', 'Pasta recipe') },
    );
  /** Stands in for `browser.action.openPopup` and `browser.sidePanel.open`. */
  const stubOpeners = () => {
    const openPopup = vi.fn(async () => undefined);
    const open = vi.fn(async () => undefined);
    const api = fakeBrowser as unknown as Record<string, unknown>;
    api.action = { ...(api.action as object), openPopup };
    api.sidePanel = { open };
    return { openPopup, open };
  };

  beforeEach(async () => {
    await quickSaveRecordValue.update(() => saved());
  });
  afterEach(() => vi.unstubAllEnvs());

  it('is left out by default, and opens what the setting says', () => {
    expect(actionIds(saved())).toEqual(['undo']);
    expect(actionIds(saved(), { quickSaveOpenButton: 'popup' })).toEqual(['undo', 'openPopup']);
    expect(actionIds(saved(), { quickSaveOpenButton: 'manager' })).toEqual(['undo', 'openManager']);
    expect(quickSaveActions(saved(), settings({ quickSaveOpenButton: 'side_panel' }))).toEqual([
      { id: 'undo', label: 'Undo' },
      { id: 'openSidePanel', label: 'Open side panel' },
    ]);
  });

  it('shows only in a page, for a page that is saved', () => {
    const popup = { quickSaveOpenButton: 'popup' } as const;
    expect(actionIds(saved({ status: 'duplicate' }), popup)).toEqual(['openPopup']);
    expect(actionIds(saved({ delivery: 'popup' }), popup)).toEqual(['undo']);
    expect(actionIds(saved({ status: 'removed', bookmarkId: undefined }), popup)).toEqual([]);
    expect(actionIds(saved({ status: 'failed', mode: 'ai' }), popup)).toEqual([
      'retry',
      'saveWithoutAI',
    ]);
  });

  it('offers no side panel in Firefox, which cannot open one from a page', () => {
    const values = (browser: string) => {
      vi.stubEnv('BROWSER', browser);
      // The settings' labels and options are kept until the language changes.
      setLanguage('ja');
      setLanguage('en');
      return getSettingsFieldMeta().quickSaveOpenButton.options?.map(({ value }) => value);
    };
    expect(values('chrome')).toEqual(['none', 'popup', 'side_panel', 'manager']);
    expect(values('firefox')).toEqual(['none', 'popup', 'manager']);
    expect(actionIds(saved(), { quickSaveOpenButton: 'side_panel' })).toEqual(['undo']);
  });

  it('opens the side panel before anything else, while the click still counts', async () => {
    const { open } = stubOpeners();
    const response = press('openSidePanel');
    // Checked before awaiting: a call after an await would have lost the click.
    expect(open).toHaveBeenCalledExactlyOnceWith({ windowId: 1 });
    // The save and its notification stay as they were.
    expect((await response)?.view).toMatchObject({ id: 'q-open', title: 'Saved to Cooking' });
    expect(await quickSaveRecordValue.get()).toEqual(saved({ at: expect.any(Number) }));
    expect(bookmarks.writes).toEqual([]);
  });

  it('says what to do when the browser does not open the popup', async () => {
    const { openPopup } = stubOpeners();
    expect((await press('openPopup'))?.view?.note).toBeUndefined();
    openPopup.mockRejectedValueOnce(new Error('openPopup requires a user gesture'));
    expect((await press('openPopup'))?.view).toMatchObject({
      title: 'Saved to Cooking',
      note: 'Your browser did not open it. Click the Bookmark Scout icon in the toolbar instead.',
    });
    // The note belongs to that press, not to the quick save.
    expect((await quickSaveRecordValue.get())?.error).toBeUndefined();
  });

  it('opens the manager on the bookmark’s folder', async () => {
    const create = vi.spyOn(fakeBrowser.tabs, 'create');
    await press('openManager');
    expect(create).toHaveBeenCalledExactlyOnceWith({
      url: fakeBrowser.runtime.getURL('/bookmarks.html?id=cooking' as never),
      active: true,
    });
  });
});

describe('quick saves in the History', () => {
  it('records a quick save and its undo as quick save changes', async () => {
    await resetAuditDatabase();
    const record = await runQuickSave('quick-save', tab('https://react.dev/learn', 'React'));
    expect(record.status).toBe('saved');
    await undoQuickSave(record);
    const [undo, save, ...others] = await auditRecords();
    expect(others).toEqual([]);
    expect(save).toMatchObject({
      source: 'quick_save',
      label: { action: 'add', title: 'React' },
      state: 'verified_success',
    });
    expect(undo).toMatchObject({ source: 'quick_save', label: { action: 'delete' } });
  });
});

describe('Save a Cover With Quick Save', () => {
  const PAGE_URL = 'https://react.dev/learn';
  const self = () => ({ id: fakeBrowser.runtime.id, tab: tab('', '') });
  const coverIds = async () => [...(await getCoverInfos()).values()].map((info) => info.bookmarkId);

  beforeEach(async () => {
    await clearCovers();
    vi.stubGlobal('createImageBitmap', async () => ({
      width: 1600,
      height: 1000,
      close: () => undefined,
    }));
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        constructor(
          readonly width: number,
          readonly height: number,
        ) {}
        getContext() {
          return { drawImage: () => undefined };
        }
        async convertToBlob({ type }: { type: string }) {
          return new Blob([new Uint8Array(9)], { type });
        }
      },
    );
    vi.spyOn(fakeBrowser.tabs, 'get').mockResolvedValue(tab(PAGE_URL, 'Quick Start'));
    (fakeBrowser.tabs as unknown as Record<string, unknown>).captureVisibleTab = vi.fn(async () =>
      pngDataUrl(1600, 1000),
    );
    // The page names no image; the notification cannot be drawn here, so the popup shows it.
    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockResolvedValue([
      { frameId: 0, result: { url: PAGE_URL, metas: [] } },
    ] as never);
  });

  afterEach(() => vi.unstubAllGlobals());

  /** Runs a quick save and waits until its cover is noted on it. */
  const saveWithCover = async () => {
    const record = await runQuickSave('quick-save', tab(PAGE_URL, 'Quick Start'));
    await vi.waitFor(async () => expect((await quickSaveRecordValue.get())?.cover).toBeDefined());
    return record;
  };

  it('keeps a picture of the tab for the new bookmark and offers Remove cover beside Undo', async () => {
    await saveSettings({ coversEnabled: true, quickSaveCover: true });
    const record = await saveWithCover();
    const stored = await quickSaveRecordValue.get();
    expect(stored?.cover).toEqual({ source: 'quickSave' });
    expect(await coverIds()).toEqual([record.bookmarkId]);
    expect(quickSaveActions(stored as QuickSaveRecord, settings()).map(({ id }) => id)).toEqual([
      'undo',
      'removeCover',
    ]);
    expect(
      buildQuickSaveView(stored as QuickSaveRecord, settings()).actions.map(({ label }) => label),
    ).toEqual(['Undo', 'Remove cover']);
  });

  it('keeps none while Save a Cover With Quick Save or Fetch Covers is off', async () => {
    await runQuickSave('quick-save', tab(PAGE_URL, 'Quick Start'));
    await saveSettings({ coversEnabled: true, quickSaveCover: false });
    await runQuickSave('quick-save', tab('https://react.dev/reference', 'Reference'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await coverIds()).toEqual([]);
    expect(fakeBrowser.tabs.captureVisibleTab).not.toHaveBeenCalled();
  });

  it('Undo removes the bookmark and the cover it got', async () => {
    await saveSettings({ coversEnabled: true, quickSaveCover: true });
    const record = await saveWithCover();
    const response = await handleQuickSaveAction(
      { type: 'quick-save/action', id: record.id, action: 'undo' },
      self(),
    );
    expect(response?.view?.title).toBe('Bookmark removed');
    expect(bookmarks.get(record.bookmarkId ?? '')).toBeUndefined();
    expect(await coverIds()).toEqual([]);
  });

  it('Remove cover removes only the cover, and Undo is still offered', async () => {
    await saveSettings({ coversEnabled: true, quickSaveCover: true });
    const record = await saveWithCover();
    const response = await handleQuickSaveAction(
      { type: 'quick-save/action', id: record.id, action: 'removeCover' },
      self(),
    );
    expect(response?.view?.actions.map(({ id }) => id)).toEqual(['undo']);
    expect(bookmarks.get(record.bookmarkId ?? '')).toBeDefined();
    expect(await coverIds()).toEqual([]);
    expect((await quickSaveRecordValue.get())?.cover).toBeUndefined();
  });
});
