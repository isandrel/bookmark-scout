/**
 * Options > For developers > Local AI agents: what the choice in "Approval for changes" does with each
 * kind of action (`src/lib/agent-rules.ts`), folded until asked for. Changing one rule copies the
 * rules shown here into the user's own (`agentBridgeRules`) and switches the choice to Custom;
 * choosing another there goes back to its rules. Kinds that change something show while Allow
 * changes is on.
 */
import { ChevronRight } from 'lucide-react';
import { useId, useState } from 'react';

const PANEL_ID = 'agent-bridge-rules';

const RULE_LABEL_KEYS: Record<AgentRule, MessageKey> = {
  allow: 'agentRule_allow',
  ask: 'agentRule_ask',
  block: 'agentRule_block',
};

const KIND_LABEL_KEYS: Record<AgentRuleKind, MessageKey> = {
  lookUp: 'agentRuleKind_lookUp',
  readPages: 'agentRuleKind_readPages',
  export: 'agentRuleKind_export',
  save: 'agentRuleKind_save',
  edit: 'agentRuleKind_edit',
  move: 'agentRuleKind_move',
  addTags: 'agentRuleKind_addTags',
  replaceTags: 'agentRuleKind_replaceTags',
  delete: 'agentRuleKind_delete',
  undo: 'agentRuleKind_undo',
  import: 'agentRuleKind_import',
  searches: 'agentRuleKind_searches',
  smartRules: 'agentRuleKind_smartRules',
  tools: 'agentRuleKind_tools',
  settings: 'agentRuleKind_settings',
};

function RuleRow({
  kind,
  rule,
  onChange,
}: {
  kind: AgentRuleKind;
  rule: AgentRule;
  onChange: (rule: AgentRule) => void;
}) {
  const labelId = useId();
  return (
    <li
      data-kind={kind}
      className="flex min-h-10 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-1.5"
    >
      <span id={labelId} className="min-w-0 flex-1 basis-48 text-sm">
        {t(KIND_LABEL_KEYS[kind])}
      </span>
      <SegmentedControl
        aria-labelledby={labelId}
        value={rule}
        options={agentRuleSchema.options.map((value) => ({
          value,
          label: t(RULE_LABEL_KEYS[value]),
        }))}
        onValueChange={(next) => {
          const parsed = agentRuleSchema.safeParse(next);
          if (parsed.success) onChange(parsed.data);
        }}
      />
    </li>
  );
}

export function AgentRulesPanel() {
  const { value: approval } = useSetting('agentBridgeApproval');
  const { value: own } = useSetting('agentBridgeRules');
  const { value: writes } = useSetting('agentBridgeWrites');
  const [open, setOpen] = useState(false);
  const rules = agentRules({ agentBridgeApproval: approval, agentBridgeRules: own });
  const change = (kind: AgentRuleKind, rule: AgentRule) =>
    void saveSettings({
      agentBridgeApproval: 'custom',
      agentBridgeRules: { ...rules, [kind]: rule },
    }).catch(notifySettingNotSaved);
  const groups = [
    { titleKey: 'settings_askAiReads' as const, kinds: AGENT_READ_KINDS },
    ...(writes
      ? [
          {
            titleKey: 'settings_askAiWrites' as const,
            kinds: AGENT_RULE_KINDS.filter((kind) => !AGENT_READ_KINDS.includes(kind)),
          },
        ]
      : []),
  ];

  return (
    <OptionsPanel
      id={PANEL_ID}
      data-testid={PANEL_ID}
      title={t('settings_agentBridgeRules')}
      description={t('settings_agentBridgeRulesDesc')}
    >
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger className="group/rules inline-flex items-center gap-1 rounded-sm text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ChevronRight
            aria-hidden="true"
            className="h-4 w-4 transition-transform group-data-[panel-open]/rules:rotate-90"
          />
          {t('agentRules_show')}
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-3 space-y-3">
          {groups.map((group) => (
            <fieldset key={group.titleKey} className="space-y-1">
              <legend className="text-sm font-medium">{t(group.titleKey)}</legend>
              <ul className="divide-y rounded-md border">
                {group.kinds.map((kind) => (
                  <RuleRow
                    key={kind}
                    kind={kind}
                    rule={rules[kind]}
                    onChange={(rule) => change(kind, rule)}
                  />
                ))}
              </ul>
            </fieldset>
          ))}
          {!writes && <p className="text-xs text-muted-foreground">{t('agentRules_writesOff')}</p>}
        </CollapsibleContent>
      </Collapsible>
    </OptionsPanel>
  );
}
