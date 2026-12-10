import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { z } from 'zod';
import { SETTING_NUMBER_BOUNDS } from '@/lib/settings-schema';
import { generateAIObject } from '@/services/ai-client';
import {
  createRecommendedFolderBookmark,
  type FolderRecommendation,
  folderRecommendationKey,
  folderRecommendationsSchema,
  normalizeConfidence,
  type RecommendedFolderError,
  resolveRecommendedFolderPath,
  toFolderRecommendations,
} from '@/services/ai-recommendation';
import { recommendFolders } from '@/services/ai-recommendation-call';
import {
  createBookmark,
  deleteBookmark,
  getBookmarkChildren,
  removeEmptyFolders,
} from '@/services/bookmarks';
import type { BookmarkTreeNode } from '@/types';

vi.mock('@/services/bookmarks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/bookmarks')>()),
  createBookmark: vi.fn(),
  deleteBookmark: vi.fn(),
  getBookmarkChildren: vi.fn(),
  removeEmptyFolders: vi.fn(),
}));
vi.mock('@/services/ai-client', () => ({
  generateAIObject: vi.fn(),
  validateAISettings: vi.fn(),
}));

const bookmark = { title: 'Current page', url: 'https://e2e.invalid/current' };

function folderTree(children: BookmarkTreeNode[]): BookmarkTreeNode[] {
  return [
    {
      id: 'root',
      title: '',
      children: [{ id: 'bar', title: 'Bookmarks Bar', children }],
    },
  ];
}

function recommendation(folderPath: string, parentPath = ''): FolderRecommendation {
  return {
    type: 'new',
    folderPath,
    parentPath,
    confidence: 0.9,
    reason: 'Fixture recommendation',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(deleteBookmark).mockResolvedValue();
  vi.mocked(getBookmarkChildren).mockResolvedValue([]);
  // Saves go through the history writer, which (importing the real module) calls the browser:
  // route those calls to the mocks the tests set up.
  vi.spyOn(fakeBrowser.bookmarks, 'create').mockImplementation((details) =>
    vi.mocked(createBookmark)(details),
  );
  vi.spyOn(fakeBrowser.bookmarks, 'removeTree').mockImplementation((id) =>
    vi.mocked(deleteBookmark)(id),
  );
  vi.spyOn(fakeBrowser.bookmarks, 'get').mockImplementation((async (id) => [
    { id, parentId: 'agents', title: 'Already saved', url: bookmark.url },
  ]) as typeof fakeBrowser.bookmarks.get);
  vi.spyOn(fakeBrowser.bookmarks, 'update').mockImplementation((async (id, changes) => ({
    id,
    parentId: 'agents',
    title: changes.title ?? 'Already saved',
    url: bookmark.url,
  })) as typeof fakeBrowser.bookmarks.update);
});

describe('[mocked provider contract] folder recommendations', () => {
  const settings = { enabled: true, provider: 'openai', model: 'm', apiKey: 'synthetic-key' };
  const largest = SETTING_NUMBER_BOUNDS.aiMaxRecommendations.max + 2;
  // One folder per suggestion: suggestions that lead to the same folder are shown once.
  const folders = folderTree(
    Array.from({ length: largest }, (_, index) => ({
      id: index === 0 ? 'news' : `news-${index}`,
      parentId: 'bar',
      title: index === 0 ? 'News' : `News ${index}`,
      children: [],
    })),
  );
  const suggestions = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      type: 'existing' as const,
      folderPath: index === 0 ? 'Bookmarks Bar/News' : `Bookmarks Bar/News ${index}`,
      parentPath: '',
      confidence: 0.9 - index / 100,
      reason: `Reason ${index}`,
    }));

  it.each([1, 3, 7, 10])('asks for and accepts %i recommendations', async (count) => {
    vi.mocked(generateAIObject).mockResolvedValue({
      object: { recommendations: suggestions(count) },
    } as never);

    const result = await recommendFolders(bookmark, folders, settings, count);

    const [request] = vi.mocked(generateAIObject).mock.lastCall ?? [];
    expect(request).toMatchObject({ settings, source: 'folderRecommendation' });
    const { schema, system } = request as unknown as { schema: z.ZodType; system: string };
    expect(schema.safeParse({ recommendations: suggestions(count) }).success).toBe(true);
    expect(system).toContain(`Return exactly ${count} folder recommendations`);
    // The rule once listed exactly three slots whatever the count.
    expect(system).not.toContain('third best');
    expect(result).toHaveLength(count);
    expect(result[0].folderId).toBe('news');
  });

  it('accepts more suggestions than the largest setting and keeps the requested count', async () => {
    const extra = largest;
    vi.mocked(generateAIObject).mockResolvedValue({
      object: { recommendations: suggestions(extra) },
    } as never);

    const result = await recommendFolders(bookmark, folders, settings, 3);

    const [request] = vi.mocked(generateAIObject).mock.lastCall ?? [];
    const { schema } = request as unknown as { schema: z.ZodType };
    // A provider that ignores the count once failed the whole request.
    expect(schema.safeParse({ recommendations: suggestions(extra) }).success).toBe(true);
    expect(result.map((item) => item.reason)).toEqual(['Reason 0', 'Reason 1', 'Reason 2']);
  });
});

describe('[mocked provider contract] normalizing a folder suggestion answer', () => {
  const folders = folderTree([
    {
      id: 'dev',
      parentId: 'bar',
      title: 'Dev',
      children: [{ id: 'react', parentId: 'dev', title: 'React', children: [] }],
    },
    { id: 'news', parentId: 'bar', title: 'News', children: [] },
  ]);
  const item = (fields: Partial<Record<string, unknown>>) => ({
    type: 'existing',
    folderPath: 'Bookmarks Bar/News',
    parentPath: '',
    confidence: 0.5,
    reason: 'Fixture',
    ...fields,
  });
  const normalize = (items: unknown[], max = 10) =>
    toFolderRecommendations(
      folderRecommendationsSchema.parse({ recommendations: items }),
      folders,
      max,
    );

  it('rescales percentages and clamps every confidence to 0-1', () => {
    expect([85, 0.4, 1, 100, 250, -3].map(normalizeConfidence)).toEqual([0.85, 0.4, 1, 1, 1, 0]);
    const result = normalize([
      item({ confidence: 85 }),
      item({ folderPath: 'Bookmarks Bar/Dev', confidence: -0.2 }),
    ]);
    expect(result.map((rec) => rec.confidence)).toEqual([0.85, 0]);
  });

  it('drops a malformed suggestion and keeps the others', () => {
    const parsed = folderRecommendationsSchema.safeParse({
      recommendations: [
        item({ confidence: 'high' }),
        item({ type: 'somewhere' }),
        'not an object',
        null,
        item({ folderPath: 'Bookmarks Bar/Dev/React', reason: 'Kept' }),
      ],
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.recommendations.map((rec) => rec.reason)).toEqual(['Kept']);
  });

  it('reads an empty list as no suggestions rather than a broken answer', () => {
    expect(folderRecommendationsSchema.safeParse({ recommendations: [] }).success).toBe(true);
    expect(normalize([])).toEqual([]);
    // A suggestion without a folder name cannot be saved, so it is left out too.
    expect(normalize([item({ type: 'new', folderPath: ' / ' })])).toEqual([]);
  });

  it('offers an "existing" folder that is not in the tree as a new folder', () => {
    const [rec] = normalize([item({ folderPath: 'Bookmarks Bar/Dev/Vue' })]);
    expect(rec).toMatchObject({ type: 'new', folderPath: 'Bookmarks Bar/Dev/Vue' });
    expect(rec.folderId).toBeUndefined();
  });

  it('offers a "new" folder that already exists as that folder, with its id and real path', () => {
    const [rec] = normalize([item({ type: 'new', folderPath: 'React', parentPath: 'dev' })]);
    expect(rec).toMatchObject({
      type: 'existing',
      folderId: 'react',
      folderPath: 'Bookmarks Bar/Dev/React',
      parentPath: '',
    });
  });

  it('shows suggestions that lead to the same folder once, first one kept, before the count', () => {
    const result = normalize(
      [
        item({ folderPath: 'Bookmarks Bar/News', reason: 'First' }),
        item({ type: 'new', folderPath: 'news', reason: 'Same folder' }),
        item({ type: 'new', folderPath: 'Dev/Vue', reason: 'New one' }),
        item({ type: 'new', folderPath: 'Bookmarks Bar/Dev/vue', reason: 'Same new one' }),
        item({ folderPath: 'Dev/React', reason: 'Third' }),
      ],
      3,
    );
    expect(result.map((rec) => rec.reason)).toEqual(['First', 'New one', 'Third']);
    const keys = result.map(folderRecommendationKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('recommended folder paths', () => {
  // Real titles may contain the path separator.
  const folders = folderTree([
    {
      id: 'dev',
      parentId: 'bar',
      title: 'Dev',
      children: [
        { id: 'cicd', parentId: 'dev', title: 'CI/CD', children: [] },
        { id: 'ci', parentId: 'dev', title: 'CI', children: [] },
      ],
    },
    { id: 'script', parentId: 'bar', title: '<script>alert(1)</script>', children: [] },
  ]);

  it.each([
    ['Bookmarks Bar/Dev/CI/CD/Pipelines', ['Bookmarks Bar', 'Dev', 'CI/CD'], ['Pipelines']],
    ['Dev/CI/CD', ['Bookmarks Bar', 'Dev', 'CI/CD'], []],
    ['Dev/CI/Builds', ['Bookmarks Bar', 'Dev', 'CI'], ['Builds']],
    [
      'Bookmarks Bar/<script>alert(1)</script>/Sub',
      ['Bookmarks Bar', '<script>alert(1)</script>'],
      ['Sub'],
    ],
    ['bookmarks bar / dev / New/Deeper', ['Bookmarks Bar', 'Dev'], ['New', 'Deeper']],
  ])('resolves %s against real folder titles', (path, existingTitles, newTitles) => {
    const resolved = resolveRecommendedFolderPath(recommendation(path), folders);
    expect(resolved.existingTitles).toEqual(existingTitles);
    expect(resolved.newTitles).toEqual(newTitles);
  });

  it('creates only the missing folders inside a folder whose title contains "/"', async () => {
    vi.mocked(createBookmark)
      .mockResolvedValueOnce({ id: 'pipelines', parentId: 'cicd', title: 'Pipelines' })
      .mockResolvedValueOnce({ id: 'saved', parentId: 'pipelines', title: bookmark.title });

    const result = await createRecommendedFolderBookmark(
      recommendation('Bookmarks Bar/Dev/CI/CD/Pipelines'),
      bookmark,
      folders,
    );

    expect(createBookmark).toHaveBeenNthCalledWith(1, { parentId: 'cicd', title: 'Pipelines' });
    expect(result).toMatchObject({
      folderId: 'pipelines',
      folderTitles: ['Bookmarks Bar', 'Dev', 'CI/CD', 'Pipelines'],
      createdFolderIds: ['pipelines'],
    });
  });

  it('rejects a path with no folder names', () => {
    expect(() => resolveRecommendedFolderPath(recommendation(' / '), folders)).toThrow(
      'invalid-path',
    );
  });
});

describe('recommended folder bookmark creation', () => {
  it('creates missing path segments and saves the bookmark', async () => {
    vi.mocked(createBookmark)
      .mockResolvedValueOnce({ id: 'research', parentId: 'parent', title: 'Research' })
      .mockResolvedValueOnce({ id: 'agents', parentId: 'research', title: 'Agents' })
      .mockResolvedValueOnce({
        id: 'saved',
        parentId: 'agents',
        title: bookmark.title,
        url: bookmark.url,
      });

    const result = await createRecommendedFolderBookmark(
      recommendation('E2E Parent/Research/Agents'),
      bookmark,
      folderTree([{ id: 'parent', title: 'E2E Parent', children: [] }]),
    );

    expect(result).toEqual({
      status: 'created',
      folderId: 'agents',
      folderTitles: ['Bookmarks Bar', 'E2E Parent', 'Research', 'Agents'],
      bookmarkId: 'saved',
      createdFolderIds: ['research', 'agents'],
    });
    expect(createBookmark).toHaveBeenNthCalledWith(1, {
      parentId: 'parent',
      title: 'Research',
    });
    expect(createBookmark).toHaveBeenNthCalledWith(2, {
      parentId: 'research',
      title: 'Agents',
    });
    expect(createBookmark).toHaveBeenNthCalledWith(3, {
      parentId: 'agents',
      title: bookmark.title,
      url: bookmark.url,
    });
  });

  it('reuses an existing path and does not add a duplicate URL', async () => {
    vi.mocked(getBookmarkChildren).mockResolvedValue([
      { id: 'saved', parentId: 'agents', title: 'Already saved', url: bookmark.url },
    ]);

    const result = await createRecommendedFolderBookmark(
      recommendation('E2E Parent/Agents'),
      bookmark,
      folderTree([
        {
          id: 'parent',
          title: 'E2E Parent',
          children: [{ id: 'agents', parentId: 'parent', title: 'Agents', children: [] }],
        },
      ]),
    );

    expect(result.status).toBe('duplicate');
    expect(result.bookmarkId).toBe('saved');
    expect(result.titleUpdated).toBeUndefined();
    expect(createBookmark).not.toHaveBeenCalled();
  });

  it('renames the existing bookmark when the popup title changed', async () => {
    vi.mocked(getBookmarkChildren).mockResolvedValue([
      { id: 'saved', parentId: 'agents', title: 'Already saved', url: bookmark.url },
    ]);

    const result = await createRecommendedFolderBookmark(
      recommendation('E2E Parent/Agents'),
      { ...bookmark, title: 'Renamed page' },
      folderTree([
        {
          id: 'parent',
          title: 'E2E Parent',
          children: [{ id: 'agents', parentId: 'parent', title: 'Agents', children: [] }],
        },
      ]),
    );

    expect(result).toMatchObject({ status: 'duplicate', bookmarkId: 'saved', titleUpdated: true });
    expect(fakeBrowser.bookmarks.update).toHaveBeenCalledWith('saved', { title: 'Renamed page' });
    expect(createBookmark).not.toHaveBeenCalled();
  });

  it('rejects a bookmark that conflicts with a folder path segment', async () => {
    const promise = createRecommendedFolderBookmark(
      recommendation('E2E Parent/Blocked/Child'),
      bookmark,
      folderTree([
        {
          id: 'parent',
          title: 'E2E Parent',
          children: [
            {
              id: 'conflict',
              parentId: 'parent',
              title: 'Blocked',
              url: 'https://e2e.invalid/conflict',
            },
          ],
        },
      ]),
    );

    await expect(promise).rejects.toMatchObject<Partial<RecommendedFolderError>>({
      code: 'path-conflict',
      segment: 'Blocked',
    });
    expect(createBookmark).not.toHaveBeenCalled();
  });

  it('rolls back folders created before a bookmark creation failure', async () => {
    vi.mocked(createBookmark)
      .mockResolvedValueOnce({ id: 'research', parentId: 'parent', title: 'Research' })
      .mockRejectedValueOnce(new Error('Synthetic bookmark failure'));

    await expect(
      createRecommendedFolderBookmark(
        recommendation('E2E Parent/Research'),
        bookmark,
        folderTree([{ id: 'parent', title: 'E2E Parent', children: [] }]),
      ),
    ).rejects.toThrow('Synthetic bookmark failure');
    // Only while still empty: removeTree would also take whatever was put in it meanwhile.
    expect(removeEmptyFolders).toHaveBeenCalledWith(['research'], expect.any(Function));
    expect(deleteBookmark).not.toHaveBeenCalled();
  });
});
