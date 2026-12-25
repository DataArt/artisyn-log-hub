/** One rule of the session rules dialog: its text, or the constructor while it is being edited. */
import type {
  SessionRules,
  SessionRulesTagValues,
} from '../../../../../models/teams';
import { Button } from '../../../../ui/button';
import { GroupItems } from './ExpressionEditor';
import {
  findTagHints,
  type GroupDraft,
  type RuleDraft,
  type RuleProblem,
  ruleText,
} from './rule-draft';

interface RuleCardProps {
  rule: RuleDraft;
  /** Counted from 1. */
  number: number;
  policy: SessionRules['defaultPolicy'];
  tagValues: SessionRulesTagValues | undefined;
  problem: RuleProblem | undefined;
  editing: boolean;
  onEdit: () => void;
  onChange: (root: GroupDraft) => void;
  onRemove: () => void;
}

export function RuleCard({
  rule,
  number,
  policy,
  tagValues,
  problem,
  editing,
  onEdit,
  onChange,
  onRemove,
}: RuleCardProps) {
  const constructed = editing ? rule.root : undefined;
  const text = (
    <code
      className="min-w-0 font-mono text-sm [overflow-wrap:anywhere]"
      data-testid="rule-expression"
    >
      {ruleText(rule)}
    </code>
  );
  return (
    <li
      className="flex flex-col gap-3 rounded-md border border-border bg-muted/30 p-3"
      data-testid="session-rule"
    >
      <div className="flex items-start gap-3">
        <span className="shrink-0 text-sm font-semibold">Rule {number}</span>
        {!constructed && text}
        <div className="ml-auto flex shrink-0 gap-1">
          {!constructed && rule.root && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onEdit}
              data-testid="rule-edit"
            >
              Edit
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={onRemove}
            data-testid="rule-remove"
          >
            {constructed ? 'Remove rule' : 'Remove'}
          </Button>
        </div>
      </div>
      {constructed && (
        <>
          <div className="overflow-x-auto p-1">
            <GroupItems
              group={constructed}
              onChange={onChange}
              tagValues={tagValues}
              invalidTermId={problem?.termId}
            />
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">Expression</span>
            <div className="rounded border border-border bg-background px-2 py-1">
              {text}
            </div>
          </div>
        </>
      )}
      {problem && (
        <p
          className="text-xs text-destructive [overflow-wrap:anywhere]"
          role="alert"
          data-testid="rule-problem"
        >
          Rule {number} {problem.message}
        </p>
      )}
      {tagValues &&
        findTagHints(rule, policy, tagValues).map((hint) => (
          <p
            key={hint.text}
            className={
              hint.kind === 'never-stored'
                ? 'rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900 [overflow-wrap:anywhere]'
                : 'text-xs text-muted-foreground [overflow-wrap:anywhere]'
            }
            data-testid={`rule-hint-${hint.kind}`}
          >
            {hint.text}
          </p>
        ))}
    </li>
  );
}
