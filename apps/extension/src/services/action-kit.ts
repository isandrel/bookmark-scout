/**
 * What every bookmark action is built from: the definition shape, the context a call runs in,
 * the error an action returns instead of throwing, paging, and naming a folder by reference or
 * path. The actions themselves are tables (`read-actions.ts`, `item-actions.ts`); `actions.ts`
 * joins them into the one registry every surface uses: Ask AI's tools, the MCP bridge, and the
 * bookmark manager's menus.
 *
 * Text for the model (agent descriptions, errors, and hints) stays English, and the model answers
 * in the user's language. Everything the user sees (labels, chat steps) goes through `t()`.
 */
import { z } from 'zod';

export const actionLimits = readConfig(
  'ai/actions',
  z.strictObject({
    max_results: z.number().int().positive(),
    max_folders: z.number().int().positive(),
    default_folder_depth: z.number().int().positive(),
    max_folder_depth: z.number().int().positive(),
    max_refs: z.number().int().positive(),
    max_link_checks: z.number().int().positive(),
    max_suggestions: z.number().int().positive(),
    max_candidates: z.number().int().positive(),
    folder_score_decimals: z.number().int().nonnegative(),
    summary_chars: z.number().int().positive(),
    max_page_chars: z.number().int().positive(),
    max_result_chars: z.number().int().positive(),
    max_batch_steps: z.number().int().positive(),
    max_tags: z.number().int().positive(),
    max_tag_chars: z.number().int().positive(),
    max_tags_per_call: z.number().int().positive(),
    max_summary_chars: z.number().int().positive(),
    max_import_chars: z.number().int().positive(),
    max_settings: z.number().int().positive(),
    max_setting_changes: z.number().int().positive(),
    guarded_settings: z.array(z.string().min(1)),
    max_plan_operations: z.number().int().positive(),
    max_plans: z.number().int().positive(),
    plan_ttl_minutes: z.number().positive(),
    max_plan_deleted_bookmarks: z.number().int().positive(),
    search_title_weight: z.number().nonnegative(),
    search_text_weight: z.number().nonnegative(),
  }),
);

/**
 * Who is calling an action: Ask AI, a local agent through the MCP bridge (by the name it gave), or
 * the user in Bookmark Scout's own pages (`ui`, with the page they used), which runs any action
 * with input and needs no agent approval: the user asked for it.
 */
export type ActionClient =
  { kind: 'askAI' } | { kind: 'external'; name: string } | { kind: 'ui'; page: ActionUIPage };

/** The Bookmark Scout pages a user's own call comes from: every job source but an agent. */
export type ActionUIPage = Exclude<(typeof JOB_SOURCES)[number], 'agent'>;

/** The kinds of AI agent, which settings let the user limit. */
export type AgentKind = Exclude<ActionClient['kind'], 'ui'>;

export type ActionPage = { title: string; url: string };

/** The page in the last focused window's active tab, when the browser shows its URL here. */
export async function activeTabPage(): Promise<ActionPage | undefined> {
  const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  return tab?.url ? { title: tab.title ?? '', url: tab.url } : undefined;
}

/** What a tool call may use besides the bookmarks; each caller fills in what it can do. */
export type ActionContext = {
  client: ActionClient;
  settings: Settings;
  /** The page in the active tab, when this context can see it. */
  activeTab: () => Promise<ActionPage | undefined>;
  /** Reads a page's text; absent while Read page content is off or not allowed. */
  readPage?: (url: string) => Promise<{ title?: string; text: string } | undefined>;
  /**
   * The history writer of a larger change this call is part of (an approved plan), so all of it
   * is one undo step; without it, a write action records its own entry.
   */
  writer?: BookmarkWriter;
  /**
   * What the conversation so far allows, read from its messages for each call (Ask AI). Without
   * it a call is treated as coming from a conversation with unreviewed text and no known URLs.
   */
  conversation?: ActionConversation;
  /**
   * Carries out a background job command (`job-coordinator.ts`): the coordinator itself where the
   * call runs in the background (Ask AI, local agents); without it, a page sends the command there.
   */
  jobCommand?: (command: JobCommand) => Promise<JobCommandResponse>;
};

/** What a chat's messages tell a call about where its arguments may have come from. */
export type ActionConversation = {
  /** Text nobody reviewed (page text, web search results) is in the conversation. */
  untrustedContentSeen: boolean;
  /**
   * URLs the user typed or a tool result named, normalized with `conversationUrlKey`. Kept in
   * memory only: they are read again from the messages for every call.
   */
  knownUrls: ReadonlySet<string>;
};

export type ActionErrorCode =
  | 'invalid_input'
  | 'not_found'
  | 'ambiguous'
  | 'not_allowed'
  | 'unavailable'
  | 'too_large'
  | 'failed';

/** A tool's answer when it cannot do what was asked, saying why and what to try instead. */
export type ActionError = {
  error: {
    code: ActionErrorCode;
    message: string;
    hint?: string;
    candidates?: ActionFolder[];
    /** Which of the feature's own failures this is, for Bookmark Scout's pages to word. */
    reason?: string;
  };
};

export function actionError(
  code: ActionErrorCode,
  message: string,
  extra: { hint?: string; candidates?: ActionFolder[]; reason?: string } = {},
): ActionError {
  return { error: { code, message, ...extra } };
}

export function isActionError(value: unknown): value is ActionError {
  return isPlainObject(value) && isPlainObject(value.error) && typeof value.error.code === 'string';
}

/**
 * How much an action can change: `read` only looks, `write` changes bookmarks and can be undone,
 * `destructive` removes something and always asks first. Approval rules follow from it.
 */
export type ActionRisk = 'read' | 'write' | 'destructive';

/** What an action acts on, so a surface offers it only where that is at hand. */
export type ActionTarget = 'library' | 'bookmark' | 'folder' | 'page' | 'url' | 'settings';

/** How an action is offered to AI agents (Ask AI and local agents through the MCP bridge). */
export type ActionAgentExposure = {
  /** For the model: what the action does and when to use it. */
  description: string;
  /**
   * Its results carry text from web pages or other sources nobody reviewed. Once such a result
   * is in a conversation, every write asks the user first.
   */
  untrusted?: boolean;
  /**
   * It only reads but exists to change bookmarks (proposing a plan), so settings list it with
   * the actions that change bookmarks.
   */
  partOfChanges?: boolean;
  /** Offered to this kind of agent only, such as chat buttons, which only Ask AI can show. */
  only?: AgentKind;
};

/** The icon an action shows in menus, by name; the menus map names to components. */
export type ActionIconName =
  | 'appWindow'
  | 'bookmarkPlus'
  | 'chevronsDown'
  | 'chevronsUp'
  | 'clipboardPaste'
  | 'copy'
  | 'externalLink'
  | 'eye'
  | 'folderPlus'
  | 'folderSearch'
  | 'hash'
  | 'imageDown'
  | 'imageOff'
  | 'info'
  | 'link'
  | 'pencil'
  | 'scissors'
  | 'sortAZ'
  | 'trash'
  | 'venetianMask';

/** Running an action with input, as AI agents, chat buttons, and the MCP bridge do. */
export type ActionCall<Input, Output> = {
  input: z.ZodType<Input>;
  output: z.ZodType<Output>;
  /** Why the action cannot run in this context, beyond its permission, or nothing. */
  unavailable?: (context: ActionContext) => Promise<ActionError | undefined>;
  /**
   * Why this call would fail now (a plan that no longer exists, a change already undone), checked
   * before the user is asked to approve it, so nobody approves a call that cannot work. Running
   * the call checks the same again.
   */
  precheck?: (input: Input, context: ActionContext) => Promise<ActionError | undefined>;
  /**
   * What a call would change, for the rules local agents follow (`agent-rule-check.ts`). A change
   * without one counts as one item in no folder; a plannable one is read from its `plan`.
   */
  reach?: (input: Input, library: ActionLibrary) => Promise<ActionReach> | ActionReach;
  /** What a call did, in the user's language, such as the chat's step text. */
  describe: (input: Partial<Input>) => string;
  /** What the approval of a call shows when `describe` is not enough (`ActionApproval.lazy.tsx`). */
  approvalPreview?: ActionApprovalPreview<Input>;
  execute: (input: Input, context: ActionContext) => Promise<Output | ActionError>;
};

/** How far a change reaches: how many items, and the folders (by id) it changes something in. */
export type ActionReach = {
  items: number;
  /** Folders whose contents change. */
  folders: readonly string[];
  /** Folders moved, renamed, or deleted with everything in them. */
  whole: readonly string[];
};

/** Lines an approval lists, under an optional summary, in the user's language. */
export type ActionApprovalLines = { lines: string[]; summary?: string };

/**
 * What Ask AI's and the local agents' approval shows for a call, read from the call's unchecked
 * input. Without one, it shows the call's `describe` line.
 */
export type ActionApprovalPreview<Input> = {
  /**
   * The stored record the call names (the plan an apply names, the history entry an undo names),
   * read when the approval opens, so the user approves what Bookmark Scout will do, never the
   * model's account of it.
   */
  stored?: {
    /** The record's id in the input, or undefined when the input names none. */
    id: (input: Partial<Input>) => string | undefined;
    /** Its lines, or null when it is gone (expired, applied, or undone already). */
    load: (id: string) => Promise<ActionApprovalLines | null>;
    /** What the approval says when it is gone; it cannot be approved then. */
    missingKey: MessageKey;
  };
  /**
   * The lines for a call that names no stored record. A folder the input names goes through
   * `folderName`, so the user reads its path, never a reference such as `f:13`.
   */
  lines?: (input: Partial<Input>, folderName?: ApprovalFolderName) => string[];
  /** An address shown in full under the lines, since a title can hide it. */
  url?: (input: Partial<Input>) => string | undefined;
};

/** A folder an input names by reference or path, as its path now; the input's own text otherwise. */
export type ApprovalFolderName = (spec: string) => string;

/** Names folders for an approval from the library as it is now (`ActionApprovalPreview.lines`). */
export function approvalFolderName(library: ActionLibrary): ApprovalFolderName {
  return (spec) => {
    const folder = resolveActionFolder(library, spec);
    // A call naming a folder that is gone is refused before it is asked about (`checkActionCall`);
    // one deleted since shows as the agent named it.
    return isActionError(folder) ? spec : folder.path;
  };
}

/**
 * One bookmark action. Every surface takes what it needs from the same entry: a call for agents
 * and buttons, `itemMenu` and `folderMenu` for the manager's menus, and `popupMenu` for the
 * popup and side panel tree's rows (`action-menus.ts`).
 */
export type ActionDefinition<Input = unknown, Output = unknown> = {
  risk: ActionRisk;
  targets: readonly ActionTarget[];
  /** An optional permission it needs; it is not offered, and refuses, while that is missing. */
  permission?: PermissionFeature;
  /** What menus and settings call it. */
  labelKey?: MessageKey;
  icon?: ActionIconName;
  /** Present when AI agents may call it. */
  agent?: ActionAgentExposure;
  itemMenu?: ActionItemMenu;
  folderMenu?: ActionFolderMenu;
  popupMenu?: ActionPopupMenu;
  /**
   * For a write that agents make through a plan (`proposeChanges`): checks the input against the
   * library now, and says what the user approves and what the items must still be when applied.
   */
  plan?: (input: Input, library: ActionLibrary) => PlannedChange | ActionError;
  /**
   * False for an action that cannot be a step of `runBatch`: one that keeps its own undo step or
   * approval (applying a plan, undoing a change), or a batch itself.
   */
  batch?: false;
  /** An agent's call always waits for the user's approval, as a destructive one does. */
  alwaysAsk?: true;
} & (ActionCall<Input, Output> | { [Key in keyof ActionCall<Input, Output>]?: never });

/** One line of a plan as the approval shows it; titles and paths, never the model's words. */
export type PlannedChangePreview = {
  kind: 'move' | 'rename' | 'changeUrl' | 'delete' | 'createFolder';
  title: string;
  /** The folder it is in now, for a move or deletion. */
  from?: string;
  /** Where it goes, its new title, or where a new folder is created. */
  to?: string;
  /** Bookmarks inside a folder that is deleted. */
  contains?: number;
};

/** What an item must still be when a planned change is applied; it is skipped otherwise. */
export type PlannedExpectation = { id: string; parentId?: string; title: string; url?: string };

export type PlannedChange = {
  preview: PlannedChangePreview[];
  expect: PlannedExpectation[];
  /** The folder something goes into, when the change moves or creates something. */
  into?: string;
  /** Bookmarks the change deletes, counting those inside deleted folders. */
  deletes?: number;
};

/** Why an item may not be changed by an agent: the root, a permanent folder, or a managed one. */
export function unchangeableReason(library: ActionLibrary, id: string): string | undefined {
  const folder = library.folderById.get(id);
  const node = folder?.node ?? library.bookmarkById.get(id)?.node;
  if (!node) return 'It no longer exists.';
  if (!node.parentId) return 'It is the bookmarks root.';
  if (node.unmodifiable) return 'The browser manages it (a policy folder).';
  if (folder && !folder.parent) return "It is one of the browser's permanent folders.";
  return undefined;
}

/** What the model is told when an action's permission is missing, by permission feature. */
export const PERMISSION_HINTS: Partial<Record<PermissionFeature, string>> = {
  webAccess:
    'The user can allow website access by running Check Dead Links once in the Tools sidebar.',
  pageReading: 'The user can turn on Read page content in Bookmark Scout Options, AI.',
  currentTab: 'The user can let Bookmark Scout see the current tab from the side panel.',
};

/** Keeps a callable definition's input and output types tied together. */
export function defineAction<Input, Output>(
  definition: ActionDefinition<Input, Output> & ActionCall<Input, Output>,
): ActionDefinition<Input, Output> & ActionCall<Input, Output> {
  return definition;
}

/** A page of `items` from the opaque `cursor`, with the cursor for the next page. */
export function pageOf<T>(
  items: readonly T[],
  cursor: string | undefined,
  size: number,
): { items: T[]; total: number; nextCursor?: string } | ActionError {
  const offset = cursor === undefined ? 0 : Number(cursor);
  if (!Number.isInteger(offset) || offset < 0 || offset > items.length) {
    return actionError('invalid_input', `The cursor "${cursor}" is not valid.`, {
      hint: 'Pass nextCursor exactly as a previous result gave it, or leave it out to start over.',
    });
  }
  const end = offset + size;
  return {
    items: items.slice(offset, end),
    total: items.length,
    ...(end < items.length ? { nextCursor: String(end) } : {}),
  };
}

const REF_KIND_NAMES: Record<ActionRefKind, { name: string; ref: (id: string) => string }> = {
  bookmark: { name: 'bookmark', ref: toBookmarkRef },
  folder: { name: 'folder', ref: toFolderRef },
};

/** The bookmarks `refs` name, or an error naming the first that is not a bookmark. */
export function resolveActionBookmarks(
  library: ActionLibrary,
  refs: readonly string[],
): string[] | ActionError {
  const ids: string[] = [];
  for (const ref of refs) {
    const parsed = parseActionRef(ref);
    if (parsed?.kind !== 'bookmark' || !library.bookmarkById.has(parsed.id)) {
      return refProblem(library, ref, ['bookmark']);
    }
    ids.push(parsed.id);
  }
  return ids;
}

/**
 * Why `ref` names nothing of the kinds `wanted`, said so an agent can fix the call: a bare id or
 * a ref of the wrong kind gets the ref to use instead (`b:5 is a folder; use f:5 for folders`),
 * and one that names nothing is pointed to the lookups.
 */
export function refProblem(
  library: ActionLibrary,
  ref: string,
  wanted: readonly ActionRefKind[] = ['bookmark', 'folder'],
): ActionError {
  const parsed = parseActionRef(ref);
  const id = parsed?.id ?? ref.trim();
  const actual: ActionRefKind | undefined = library.folderById.has(id)
    ? 'folder'
    : library.bookmarkById.has(id)
      ? 'bookmark'
      : undefined;
  const examples = 'refs look like b:<id> for bookmarks and f:<id> for folders';
  const lookup = { hint: 'Find current refs with searchBookmarks or listFolders.' };
  if (!parsed) {
    const use = actual ? ` Use ${REF_KIND_NAMES[actual].ref(id)} for this ${actual}.` : '';
    return actionError('invalid_input', `"${ref}" is not a ref; ${examples}.${use}`, lookup);
  }
  if (!actual) {
    return actionError(
      'not_found',
      `There is no ${wanted.map((kind) => REF_KIND_NAMES[kind].name).join(' or ')} ${ref}; it may have been deleted.`,
      lookup,
    );
  }
  const asked = wanted.map((kind) => REF_KIND_NAMES[kind].ref('<id>')).join(' or ');
  if (actual !== parsed.kind) {
    const right = REF_KIND_NAMES[actual].ref(id);
    const fits = wanted.includes(actual) ? '' : ` This needs ${asked}.`;
    return actionError(
      'invalid_input',
      `${ref} is a ${actual}; use ${right} for ${actual}s.${fits}`,
      lookup,
    );
  }
  return actionError('invalid_input', `${ref} is a ${actual}; this needs ${asked}.`, lookup);
}

/** The folder a reference or path names, or an error with candidates to choose from. */
export function resolveActionFolder(
  library: ActionLibrary,
  spec: string,
): LibraryFolder | ActionError {
  const candidates = (folders: readonly LibraryFolder[]) =>
    folders
      .slice(0, actionLimits.max_candidates)
      .map((folder) => toActionFolder(folder, { counts: false }));
  const ref = parseActionRef(spec);
  if (ref) {
    const folder = ref.kind === 'folder' ? library.folderById.get(ref.id) : undefined;
    if (folder) return folder;
    if (ref.kind === 'bookmark' && library.bookmarkById.has(ref.id)) {
      return actionError('invalid_input', `${spec} is a bookmark, not a folder.`, {
        hint: 'Pass the folderRef its lookup returned, or a folder path.',
      });
    }
    return refProblem(library, spec, ['folder']);
  }
  const matches = findFoldersByPath(library, spec);
  if (matches.length === 1) return matches[0];
  // A bare folder id, such as "5" for f:5.
  if (matches.length === 0 && library.folderById.has(spec.trim())) {
    return refProblem(library, spec, ['folder']);
  }
  if (matches.length > 1) {
    return actionError('ambiguous', `Several folders match "${spec}".`, {
      hint: 'Pass one of the candidates by its ref, or its full path.',
      candidates: candidates(matches),
    });
  }
  const similar = findSimilarFolders(library, spec);
  return actionError('not_found', `No folder matches "${spec}".`, {
    hint:
      similar.length > 0
        ? 'Did you mean one of the candidates? Pass its ref.'
        : 'Call listFolders to see the folder paths.',
    ...(similar.length > 0 ? { candidates: candidates(similar) } : {}),
  });
}

/** Maps a list result's paging fields onto the output the model reads, with a narrowing hint. */
export function pagingFields(
  page: { total: number; nextCursor?: string },
  shown: number,
  narrow: string,
): { total: number; nextCursor?: string; note?: string } {
  return {
    total: page.total,
    ...(page.nextCursor
      ? {
          nextCursor: page.nextCursor,
          note: `Showing ${shown} of ${page.total}. ${narrow} Or pass nextCursor for the next page.`,
        }
      : {}),
  };
}
