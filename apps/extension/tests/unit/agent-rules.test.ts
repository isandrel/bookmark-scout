import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { setLanguage } from '@/hooks/use-i18n';
import { agentApprovalsValue } from '@/lib/agent-bridge-storage';
import {
  AGENT_READ_KINDS,
  AGENT_RULE_KINDS,
  agentRuleKindsOf,
  agentRules,
} from '@/lib/agent-rules';
import { bookmarkMetadataValue } from '@/lib/bookmark-metadata-storage';
import { defaultSettings, type Settings } from '@/lib/settings-schema';
import { getSettings, saveSettings } from '@/lib/settings-storage';
import { ACTION_IDS, agentActionIds, getAction } from '@/services/actions';
import { cancelAllAgentApprovals, registerAgentApprovals } from '@/services/agent-approvals';
import { answerAgentCall, createAgentBridgeContext } from '@/services/agent-bridge';
import { installFakeBookmarks } from '../fake-bookmarks';
import { installFakePermissions } from '../fake-permissions';

let calls = 0;
const call = (tool: string, args: Record<string, unknown>) =>
  answerAgentCall({ type: 'call', id: `r.${++calls}`, client: { name: 'Agent' }, tool, args });

const waiting = async () => (await agentApprovalsValue.get()).map((request) => request.tool);

/** What the user's rules do with a call: it ran, waits for an answer, or was refused. */
async function outcome(tool: string, args: Record<string, unknown>) {
  let answer: Awaited<ReturnType<typeof call>> | undefined;
  const answered = call(tool, args).then((result) => {
    answer = result;
  });
  await vi.waitFor(async () => {
    if (!answer && (await waiting()).length === 0) throw new Error('neither answered nor asked');
  }, 3_000);
  if (!answer) {
    cancelAllAgentApprovals();
    await answered;
    // The answer comes before the stored request is removed; the next call starts with none.
    await vi.waitFor(async () => expect(await waiting()).toEqual([]));
    return 'asked';
  }
  return answer.isError ? answer.result : 'ran';
}

/** The outcome of applying a plan of `changes`, or of proposing it when that is refused. */
async function apply(...changes: { action: string; input: Record<string, unknown> }[]) {
  const proposed = await call('proposeChanges', { summary: 'Tidy', changes });
  if (proposed.isError) return proposed.result;
  return outcome('applyChanges', { planId: proposed.result.planId });
}

const move = (refs: string[], to: string) => ({ action: 'moveBookmarks', input: { refs, to } });
const remove = (...refs: string[]) => ({ action: 'deleteBookmarks', input: { refs } });
const save = (name = 'new', folder = 'f:docs') =>
  outcome('saveBookmark', { url: `https://example.com/${name}`, title: name, folder });
const blocked = (kinds: string) => ({
  error: expect.objectContaining({
    code: 'not_allowed',
    message: `The user does not let local agents do this: ${kinds}.`,
  }),
});

beforeEach(async () => {
  fakeBrowser.reset();
  await saveSettings({
    ...defaultSettings,
    language: 'en',
    agentBridgeEnabled: true,
    agentBridgeWrites: true,
  });
  setLanguage('en');
  installFakePermissions({ permissions: ['nativeMessaging'] });
  installFakeBookmarks([
    { id: 'bar', title: 'Bookmarks Bar' },
    { id: 'docs', parentId: 'bar', title: 'Docs' },
    { id: 'work', parentId: 'bar', title: 'Work' },
    { id: 'tax', parentId: 'work', title: 'Tax' },
    { id: 't1', parentId: 'tax', title: 'Return', url: 'https://example.com/tax' },
    ...[1, 2, 3].map((n) => ({
      id: `b${n}`,
      parentId: 'docs',
      title: `Page ${n}`,
      url: `https://example.com/${n}`,
    })),
  ]);
  registerAgentApprovals();
});

describe('the kinds of action', () => {
  it('give every action that changes something a kind, and every action named an id', () => {
    const named = new Set(ACTION_IDS.filter((id) => agentRuleKindsOf(id).length > 0));
    const changing = ACTION_IDS.filter((id) => {
      const action = getAction(id);
      return action.risk !== 'read' && (action.agent || action.plan);
    });
    // Applying a plan and running a batch follow the rules of the changes in them.
    expect(changing.filter((id) => !named.has(id))).toEqual(['applyChanges', 'runBatch']);
    for (const kind of AGENT_RULE_KINDS) {
      const actions = ACTION_IDS.filter((id) => agentRuleKindsOf(id).includes(kind));
      expect(actions.length, kind).toBeGreaterThan(kind === 'lookUp' ? -1 : 0);
      const reads = AGENT_READ_KINDS.includes(kind);
      expect(actions.every((id) => (getAction(id).risk === 'read') === reads)).toBe(true);
    }
  });

  it('ask about every change by default, and let lookups through', () => {
    const rules = agentRules(defaultSettings);
    for (const kind of AGENT_RULE_KINDS) {
      expect(rules[kind], kind).toBe(AGENT_READ_KINDS.includes(kind) ? 'allow' : 'ask');
    }
  });
});

describe('auto-approving safe changes', () => {
  beforeEach(() => saveSettings({ agentBridgeApproval: 'auto' }));

  it('runs saves, renames, moves, new folders, and undoing one of them without asking', async () => {
    expect(await save()).toBe('ran');
    expect(
      await apply(
        move(['b:b1'], 'f:work'),
        { action: 'renameBookmark', input: { ref: 'b:b2', title: 'Second' } },
        { action: 'createFolder', input: { parent: 'f:docs', title: 'Inbox' } },
      ),
    ).toBe('ran');
    expect((await fakeBrowser.bookmarks.get('b1'))[0]?.parentId).toBe('work');
    const saved = await call('saveBookmark', { url: 'https://example.com/u', folder: 'f:docs' });
    expect(await outcome('undoChange', { change: saved.result.change })).toBe('ran');
  });

  it('adds tags without asking, and asks before removing or replacing them', async () => {
    const refs = ['b:b1'];
    expect(await outcome('editTags', { refs, add: ['rust'] })).toBe('ran');
    expect((await bookmarkMetadataValue.get()).b1?.tags).toEqual(['rust']);
    expect(await outcome('editTags', { refs, remove: ['rust'] })).toBe('asked');
    expect(await outcome('editTags', { refs, add: ['a'], remove: ['rust'] })).toBe('asked');
    expect(await outcome('setBookmarkDetails', { ref: 'b:b1', tags: [] })).toBe('asked');
    expect((await bookmarkMetadataValue.get()).b1?.tags).toEqual(['rust']);
  });

  it('asks about deletions, alone, in a plan, or in a batch with safe changes', async () => {
    expect(await apply(remove('b:b1'))).toBe('asked');
    expect(await apply(move(['b:b2'], 'f:work'), remove('b:b1'))).toBe('asked');
    const steps = [
      { action: 'editTags', input: { refs: ['b:b1'], add: ['a'] } },
      { action: 'changeSettings', input: { changes: { theme: 'dark' } } },
    ];
    expect(await outcome('runBatch', { steps })).toBe('asked');
    expect(await outcome('runBatch', { steps: steps.slice(0, 1) })).toBe('ran');
    expect(await fakeBrowser.bookmarks.getChildren('docs')).toHaveLength(3);
  });

  it('asks when one request changes more items than the user set, however it is split', async () => {
    await saveSettings({ agentBridgeAskAbove: 2 });
    expect(await apply(move(['b:b1', 'b:b2'], 'f:work'))).toBe('ran');
    expect(await apply(move(['b:b1', 'b:b2', 'b:b3'], 'f:tax'))).toBe('asked');
    expect(await apply(...['b1', 'b2', 'b3'].map((id) => move([`b:${id}`], 'f:tax')))).toBe(
      'asked',
    );
    const steps = ['b1', 'b2', 'b3'].map((id) => ({
      action: 'editTags',
      input: { refs: [`b:${id}`], add: ['a'] },
    }));
    expect(await outcome('runBatch', { steps })).toBe('asked');
  });
});

describe('the user’s own rules', () => {
  const own = (rules: Settings['agentBridgeRules']) =>
    saveSettings({ agentBridgeApproval: 'custom', agentBridgeRules: rules });

  it('decide each kind of action, and ask about a change with no rule of its own', async () => {
    await own({ delete: 'allow', save: 'block' });
    expect(await apply(remove('b:b1'))).toBe('ran');
    expect(await apply(move(['b:b2'], 'f:work'))).toBe('asked');
    expect(await outcome('listFolders', {})).toBe('ran');
  });

  it('count every bookmark in a deleted folder toward the limit', async () => {
    await own({ delete: 'allow' });
    await saveSettings({ agentBridgeAskAbove: 2 });
    expect(await apply(remove('f:docs'))).toBe('asked');
    expect(await apply(remove('f:tax'))).toBe('ran');
  });

  it('refuse a blocked kind before anything else, and do not offer its actions', async () => {
    await own({ edit: 'block', save: 'block', replaceTags: 'block', move: 'allow' });
    expect(await apply({ action: 'renameBookmark', input: { ref: 'b:b1', title: 'X' } })).toEqual(
      blocked('edit'),
    );
    expect(
      await apply(move(['b:b2'], 'f:work'), {
        action: 'createFolder',
        input: { parent: 'f:docs', title: 'Inbox' },
      }),
    ).toEqual(blocked('save'));
    expect(await outcome('editTags', { refs: ['b:b1'], remove: ['a'] })).toEqual(
      blocked('replaceTags'),
    );
    expect(await save()).toMatchObject({ error: { code: 'not_allowed' } });

    const context = await createAgentBridgeContext(await getSettings(), { name: 'Agent' });
    const offered = await agentActionIds(context);
    expect(offered).not.toContain('saveBookmark');
    expect(offered).not.toContain('setBookmarkDetails');
    // Adding tags and moving are still allowed.
    expect(offered).toEqual(expect.arrayContaining(['editTags', 'proposeChanges']));
  });

  it('refuse a plan proposed before its kind was blocked', async () => {
    const proposed = await call('proposeChanges', { summary: 'X', changes: [remove('b:b1')] });
    await own({ delete: 'block' });
    expect(await outcome('applyChanges', { planId: proposed.result.planId })).toEqual(
      blocked('delete'),
    );
  });

  it('can ask about lookups or block them, while changes are not allowed too', async () => {
    await saveSettings({ agentBridgeWrites: false });
    await own({ lookUp: 'ask', export: 'block' });
    expect(await outcome('searchBookmarks', { query: 'page' })).toBe('asked');
    expect(await outcome('exportBookmarkFile', { format: 'json' })).toMatchObject({
      error: { code: 'not_allowed' },
    });
    expect(await save()).toMatchObject({ error: { code: 'not_allowed' } });
  });

  it('drop a malformed rule alone, and ignore a kind this version does not know', async () => {
    await own({ delete: 'maybe', move: 'allow', teleport: 'allow' } as never);
    const settings = await getSettings();
    expect(settings.agentBridgeRules).toEqual({ move: 'allow', teleport: 'allow' });
    expect(agentRules(settings)).toMatchObject({ delete: 'ask', move: 'allow' });
  });
});

describe('folders that always ask', () => {
  beforeEach(() =>
    saveSettings({ agentBridgeApproval: 'bypass', agentBridgeAskFolders: ['work'] }),
  );

  it('ask about any change in them or in a folder inside them, even with Don’t ask', async () => {
    expect(await save('a', 'f:work')).toBe('asked');
    expect(await save('b', 'f:tax')).toBe('asked');
    expect(await apply(move(['b:b1'], 'f:tax'))).toBe('asked');
    expect(await apply(move(['b:t1'], 'f:docs'))).toBe('asked');
    expect(await apply({ action: 'renameBookmark', input: { ref: 'f:work', title: 'W' } })).toBe(
      'asked',
    );
    expect(await outcome('editTags', { refs: ['b:t1'], add: ['a'] })).toBe('asked');
    expect(await save('c')).toBe('ran');
    expect(await apply(remove('b:b1', 'b:b2', 'b:b3'))).toBe('ran');
  });

  it('ask before a folder around them is deleted or moved', async () => {
    await saveSettings({ agentBridgeAskFolders: ['tax'] });
    expect(await apply(remove('f:work'))).toBe('asked');
    expect(await apply(move(['f:work'], 'f:docs'))).toBe('asked');
    expect(await apply(remove('f:docs'))).toBe('ran');
  });

  it('ask before undoing a change made in them', async () => {
    await saveSettings({ agentBridgeAskFolders: [] });
    const saved = await call('saveBookmark', { url: 'https://example.com/z', folder: 'f:tax' });
    await saveSettings({ agentBridgeAskFolders: ['work'] });
    expect(await outcome('undoChange', { change: saved.result.change })).toBe('asked');
  });
});

describe('who may change the rules', () => {
  it('refuses an agent that tries to, even with Don’t ask', async () => {
    await saveSettings({ agentBridgeApproval: 'bypass' });
    for (const [key, value] of [
      ['agentBridgeApproval', 'auto'],
      ['agentBridgeRules', { delete: 'allow' }],
      ['agentBridgeAskAbove', 500],
      ['agentBridgeAskFolders', []],
    ] as const) {
      expect(await outcome('changeSettings', { changes: { [key]: value } })).toMatchObject({
        error: { message: `Only the user can change ${key}, in Options.` },
      });
    }
  });
});
