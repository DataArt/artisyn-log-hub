/**
 * How a team's repository link is filtered, for a row of the team Repositories tab. Rules are
 * `undefined` on servers without session rules: such a link shows all sessions.
 */
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { SessionRules } from '../../../../models/teams';
import { Badge } from '../../../ui/badge';

/** Rules shown before "+N more". */
const COLLAPSED_RULES = 3;

/** Whether the link can hide a session from the team at all. */
export function isSessionFiltered(rules: SessionRules | undefined): boolean {
  return (
    rules !== undefined &&
    (rules.defaultPolicy === 'deny' || rules.rules.length > 0)
  );
}

/** Whether existing sessions are still being checked against the rules (a failed run is retried). */
export function areSessionRulesPending(
  rules: SessionRules | undefined,
): boolean {
  return rules !== undefined && rules.status !== 'applied';
}

/** The policy and the rules' expressions. */
export function SessionRulesSummary({
  rules,
}: {
  rules: SessionRules | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  if (rules === undefined || !isSessionFiltered(rules)) {
    return (
      <span
        className="text-muted-foreground"
        data-testid="team-repo-session-rules"
      >
        All sessions
      </span>
    );
  }
  const deny = rules.defaultPolicy === 'deny';
  const hiddenRules = rules.rules.length - COLLAPSED_RULES;
  const shown = expanded ? rules.rules : rules.rules.slice(0, COLLAPSED_RULES);
  return (
    <div
      className="flex flex-col items-start gap-1.5"
      data-testid="team-repo-session-rules"
    >
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Badge variant={deny ? 'warning' : 'secondary'}>
          {deny ? 'Deny all' : 'Allow all'}
        </Badge>
        {rules.rules.length > 0
          ? 'except sessions that match'
          : 'no session is visible'}
      </div>
      <div className="flex max-h-72 flex-col items-start gap-1.5 overflow-y-auto">
        {shown.map((rule) => (
          <code
            key={rule.id}
            className="shrink-0 rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs [overflow-wrap:anywhere]"
            data-testid="team-repo-session-rule"
          >
            <span className={expanded ? undefined : 'line-clamp-2'}>
              {rule.expression}
            </span>
          </code>
        ))}
      </div>
      {hiddenRules > 0 && (
        <button
          type="button"
          className="text-xs text-muted-foreground underline decoration-dotted"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          data-testid="team-repo-rules-toggle"
        >
          {expanded ? 'Show less' : `+${hiddenRules} more`}
        </button>
      )}
    </div>
  );
}

/** The state of applying changed rules; nothing once they are applied. */
export function SessionRulesStatus({
  rules,
}: {
  rules: SessionRules | undefined;
}) {
  if (rules === undefined || !areSessionRulesPending(rules)) return null;
  return rules.status === 'failed' ? (
    <p
      className="mt-1 text-xs text-destructive"
      data-testid="team-repo-rules-status"
    >
      Applying rules failed, retrying
    </p>
  ) : (
    <p
      className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"
      title="Only sessions already checked against the new rules are visible to the team"
      data-testid="team-repo-rules-status"
    >
      <Loader2 className="size-3 animate-spin" />
      Applying rules…
    </p>
  );
}
