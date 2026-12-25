/**
 * All session rules of a team's repository link, checked against one session: which rules match, which
 * conditions inside them hold, and the tags they were checked against.
 */
import { useMemo, type ReactNode } from 'react';
import {
  matchTagExpression,
  parseTagExpression,
  printTagExpression,
  testedTags,
  type TagExpr,
  type TagSet,
} from '@loghub/session-rules';
import type { TeamVisibilityEntry } from '../../../../../models/teams';
import { cn } from '../../../../lib/cn';
import { Badge } from '../../../../ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../../../ui/dialog';

const HOLDS = 'rounded bg-emerald-50 px-0.5 text-emerald-700';

function tagSetOf(tags: TeamVisibilityEntry['sessionTags']): TagSet {
  const set = new Map<string, Set<string>>();
  for (const { key, value } of tags) {
    set.set(key, (set.get(key) ?? new Set<string>()).add(value));
  }
  return set;
}

/** Whether `child` needs parentheses inside `parent`; the parser never nests an operator in itself. */
function needsParentheses(child: TagExpr, parent: TagExpr['op']): boolean {
  if (parent === 'not') return child.op === 'and' || child.op === 'or';
  return parent === 'and' && child.op === 'or';
}

/** The text of `printTagExpression` with every condition that holds for the tags marked. */
function CheckedExpression({ expr, tags }: { expr: TagExpr; tags: TagSet }) {
  const operand = (child: TagExpr): ReactNode => {
    const text = <CheckedExpression expr={child} tags={tags} />;
    return needsParentheses(child, expr.op) ? <>({text})</> : text;
  };
  const holds = matchTagExpression(expr, tags);
  // A `not (…)` that holds is marked as a whole: what is inside it does not hold.
  if (
    expr.op === 'tag' ||
    (expr.op === 'not' && (holds || expr.expr.op === 'tag'))
  ) {
    return (
      <span className={cn(holds && HOLDS)}>{printTagExpression(expr)}</span>
    );
  }
  if (expr.op === 'not') return <>not {operand(expr.expr)}</>;
  return expr.items.map((item, index) => (
    <span key={index}>
      {index > 0 && ` ${expr.op} `}
      {operand(item)}
    </span>
  ));
}

interface TeamRuleDialogProps {
  entry: TeamVisibilityEntry;
  onClose: () => void;
}

export function TeamRuleDialog({ entry, onClose }: TeamRuleDialogProps) {
  const { rules, usedTags, tags } = useMemo(() => {
    const tags = tagSetOf(entry.sessionTags);
    const used = new Set<string>();
    const rules = entry.rules.map(({ expression, matched }, index) => {
      const parsed = parseTagExpression(expression);
      const expr = parsed.ok ? parsed.expr : null;
      if (matched && expr) {
        for (const tag of testedTags(expr, tags)) {
          used.add(JSON.stringify([tag.key, tag.value]));
        }
      }
      return { number: index + 1, expression, expr, matched };
    });
    // The answer first: a link can have up to 200 rules.
    rules.sort((a, b) => Number(b.matched) - Number(a.matched));
    return { rules, usedTags: used, tags };
  }, [entry]);

  const deny = entry.defaultPolicy === 'deny';
  const matched = rules.filter((rule) => rule.matched).length;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="flex max-h-[85vh] max-w-3xl flex-col"
        data-testid="team-rule-dialog"
      >
        <DialogHeader>
          <DialogTitle>Team rule</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {entry.teamName} · {entry.repoUrl}
          </DialogDescription>
        </DialogHeader>

        <div
          className="flex flex-wrap items-center gap-2 text-sm"
          data-testid="team-rule-result"
        >
          <Badge variant={deny ? 'warning' : 'secondary'}>
            {deny ? 'Deny all' : 'Allow all'}
          </Badge>
          {rules.length === 0
            ? 'no rules'
            : `except sessions that match a rule: ${matched} of ${rules.length} ${matched === 1 ? 'matches' : 'match'} this session`}
        </div>

        {rules.length > 0 && (
          <div className="min-h-0 flex-1 overflow-y-auto rounded-md border border-border">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-muted text-left text-muted-foreground">
                <tr>
                  <th className="w-10 px-2 py-1.5 text-right font-medium">#</th>
                  <th className="w-24 px-2 py-1.5 font-medium">Result</th>
                  <th className="px-2 py-1.5 font-medium">Rule</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((rule) => (
                  <tr
                    key={rule.number}
                    className={cn(
                      'border-t border-border align-top',
                      !rule.matched && 'text-muted-foreground',
                    )}
                    data-testid="team-rule-row"
                    data-matched={rule.matched}
                  >
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {rule.number}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      {rule.matched ? (
                        <span className="font-medium text-emerald-700">
                          Matched
                        </span>
                      ) : (
                        'No match'
                      )}
                    </td>
                    <td className="px-2 py-1.5 font-mono leading-relaxed [overflow-wrap:anywhere]">
                      {rule.expr ? (
                        <CheckedExpression expr={rule.expr} tags={tags} />
                      ) : (
                        rule.expression
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex shrink-0 flex-col gap-1.5">
          <p className="text-xs text-muted-foreground">
            Session tags. Green: the tags that made a rule match, and the
            conditions above that hold for this session.
          </p>
          <div
            className="flex max-h-28 flex-wrap gap-1 overflow-y-auto"
            data-testid="team-rule-tags"
          >
            {entry.sessionTags.length === 0 ? (
              <span className="text-xs">The session has no OTEL tags.</span>
            ) : (
              entry.sessionTags.map(({ key, value }) => (
                <code
                  key={JSON.stringify([key, value])}
                  className={cn(
                    'rounded border border-border px-1.5 py-0.5 font-mono text-xs [overflow-wrap:anywhere]',
                    usedTags.has(JSON.stringify([key, value])) &&
                      'border-emerald-200 bg-emerald-50 text-emerald-700',
                  )}
                >
                  {printTagExpression({ op: 'tag', key, value })}
                </code>
              ))
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
