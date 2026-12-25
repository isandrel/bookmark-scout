/**
 * Whether a local agent's call runs, asks the user first, or is refused: the rule for each kind of
 * action in it (`src/lib/agent-rules.ts`), where refusing wins over asking and asking over allowing.
 * An allowed change still asks when it reaches into a folder the user protects
 * (`agentBridgeAskFolders`) or, unless the user chose not to be asked, when one call changes more
 * items than `agentBridgeAskAbove`. A plan and a batch follow the rules of the changes in them, as
 * stored or sent, never the agent's own account of them.
 */

export type AgentRuleDecision =
  | { rule: 'allow' | 'ask' }
  /** The kinds of action in the call the user blocks. */
  | { rule: 'block'; kinds: AgentRuleKind[] };

type Call = { action: string; input?: unknown };

/** The changes a call holds, or the call itself. */
async function callsIn({ action, input }: Call): Promise<Call[]> {
  const args = isPlainObject(input) ? input : {};
  const listed = (value: unknown) => (Array.isArray(value) ? (value as Call[]) : []);
  if (action === 'runBatch') return (await Promise.all(listed(args.steps).map(callsIn))).flat();
  if (action === 'proposeChanges') return listed(args.changes);
  if (action === 'applyChanges') {
    return (await getActionPlan(String(args.planId)))?.operations ?? [];
  }
  return [{ action, input: args }];
}

/** The kinds of one call. Editing tags is told apart by what it does with them. */
function kindsOf({ action, input }: Call): AgentRuleKind[] {
  const kinds = agentRuleKindsOf(action);
  if (action === 'editTags' && isPlainObject(input)) {
    const has = (list: unknown) => Array.isArray(list) && list.length > 0;
    return kinds.filter((kind) => has(kind === 'addTags' ? input.add : input.remove));
  }
  return kinds.length === 0 && isActionId(action) && getAction(action).risk === 'read'
    ? ['lookUp']
    : kinds;
}

/** Whether a change is in a protected folder, or takes one along with a folder around it. */
function reachesFolder(
  reach: ActionReach,
  protectedIds: readonly string[],
  library: ActionLibrary,
): boolean {
  const folder = (id: string) => library.folderById.get(id);
  return protectedIds.some((id) => {
    const guarded = folder(id);
    if (!guarded) return false;
    return (
      reach.folders.some((touched) => {
        const at = folder(touched);
        return at !== undefined && isInFolder(at, guarded);
      }) ||
      reach.whole.some((moved) => {
        const around = folder(moved);
        return around !== undefined && isInFolder(guarded, around);
      })
    );
  });
}

/** Decides a call that would work (`checkActionCall`) by the user's rules. */
export async function decideAgentCall(
  action: ActionId,
  input: unknown,
  settings: Settings,
): Promise<AgentRuleDecision> {
  const rules = agentRules(settings);
  const calls = await callsIn({ action, input });
  const kinds = calls.map(kindsOf);
  const blocked = [...new Set(kinds.flat())].filter((kind) => rules[kind] === 'block');
  if (blocked.length > 0) return { rule: 'block', kinds: blocked };
  // Proposing changes nothing; applying the plan is what asks.
  if (action === 'proposeChanges') return { rule: rules.lookUp === 'ask' ? 'ask' : 'allow' };
  // A change of no known kind asks: a rule can only allow what it names.
  if (kinds.some((own) => own.length === 0 || own.some((kind) => rules[kind] === 'ask'))) {
    return { rule: 'ask' };
  }
  const changes = calls.filter(
    (call) => isActionId(call.action) && getAction(call.action).risk !== 'read',
  );
  const limited = settings.agentBridgeApproval !== 'bypass';
  if (changes.length === 0 || (!limited && settings.agentBridgeAskFolders.length === 0)) {
    return { rule: 'allow' };
  }
  const library = await loadActionLibrary();
  let items = 0;
  for (const change of changes) {
    const reach = await actionReach(change.action as ActionId, change.input ?? {}, library);
    items += reach.items;
    if (reachesFolder(reach, settings.agentBridgeAskFolders, library)) return { rule: 'ask' };
  }
  return { rule: limited && items > settings.agentBridgeAskAbove ? 'ask' : 'allow' };
}
