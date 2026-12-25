/** Edits which sessions of a linked repository the team sees: the default policy and its rules. */
import { useMemo, useState } from 'react';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { MAX_RULES_PER_LINK } from '@loghub/session-rules';
import type {
  SessionRules,
  SessionRulesBody,
} from '../../../../../models/teams';
import {
  ApiError,
  fetchSessionRulesTagValues,
  previewSessionRules,
  saveSessionRules,
} from '../../../../api';
import { useDebounce } from '../../../../hooks/useDebounce';
import { cn } from '../../../../lib/cn';
import { Button } from '../../../../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../../../ui/dialog';
import {
  blankRule,
  findRuleProblem,
  invalidRuleMessage,
  type RuleDraft,
  type RuleProblem,
  ruleOf,
  ruleText,
} from './rule-draft';
import { RuleCard } from './RuleCard';

const PREVIEW_DELAY_MS = 400;

const POLICIES = [
  {
    value: 'allow',
    label: 'Allow all',
    text: 'The team sees every session, except those a deny rule matches.',
    rulesTitle: 'Deny rules',
    rulesText: 'A session is hidden when any rule matches it.',
  },
  {
    value: 'deny',
    label: 'Deny all',
    text: 'The team sees no session, except those an allow rule matches.',
    rulesTitle: 'Allow rules',
    rulesText: 'A session is visible when any rule matches it.',
  },
] as const;

interface SessionRulesDialogProps {
  teamId: number;
  linkId: number;
  repoUrl: string;
  /** Read once, when the dialog opens. */
  saved: SessionRules;
  onClose: () => void;
}

export function SessionRulesDialog({
  teamId,
  linkId,
  repoUrl,
  saved,
  onClose,
}: SessionRulesDialogProps) {
  const queryClient = useQueryClient();
  const [policy, setPolicy] = useState(saved.defaultPolicy);
  const [rules, setRules] = useState<RuleDraft[]>(() =>
    saved.rules.map((rule) => ruleOf(rule.expression)),
  );
  const [editedRuleId, setEditedRuleId] = useState<number>();

  const { data: tagValues, isError: tagValuesFailed } = useQuery({
    queryKey: ['session-rules-tag-values', teamId, linkId],
    queryFn: () => fetchSessionRulesTagValues(teamId, linkId),
  });

  const ownProblems = useMemo(() => rules.map(findRuleProblem), [rules]);
  /** What Save sends; `undefined` while a rule cannot be saved. */
  const body = useMemo<SessionRulesBody | undefined>(
    () =>
      ownProblems.some((problem) => problem !== undefined)
        ? undefined
        : {
            defaultPolicy: policy,
            rules: rules.map((rule) => ({ expression: ruleText(rule) })),
          },
    [ownProblems, policy, rules],
  );

  const previewBody = useDebounce(body, PREVIEW_DELAY_MS);
  const preview = useQuery({
    queryKey: ['session-rules-preview', teamId, linkId, previewBody],
    queryFn: () =>
      previewBody ? previewSessionRules(teamId, linkId, previewBody) : null,
    enabled: previewBody !== undefined,
    placeholderData: keepPreviousData,
  });
  const previewIsCurrent = previewBody === body && !preview.isPlaceholderData;

  const save = useMutation({
    mutationFn: (sent: SessionRulesBody) =>
      saveSessionRules(teamId, linkId, sent),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['team-repos', teamId] });
      void queryClient.invalidateQueries({
        queryKey: ['session-team-visibility'],
      });
      onClose();
    },
  });
  // An answer to rules that were changed since says nothing about the current ones.
  const saveError = save.variables === body ? save.error : null;

  const serverError =
    saveError ?? (previewIsCurrent && body ? preview.error : null);
  const refused =
    serverError instanceof ApiError ? serverError.invalidRule : undefined;
  const problems: (RuleProblem | undefined)[] = ownProblems.map(
    (problem, index) =>
      problem ??
      (serverError && refused?.index === index
        ? { message: invalidRuleMessage(serverError.message, refused.position) }
        : undefined),
  );
  const firstProblem = problems.findIndex((problem) => problem !== undefined);

  function addRule() {
    const rule = blankRule();
    setRules([...rules, rule]);
    setEditedRuleId(rule.id);
  }

  const { rulesTitle, rulesText } =
    policy === 'deny' ? POLICIES[1] : POLICIES[0];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="flex max-h-[90vh] max-w-4xl flex-col"
        // A stray click must not throw the unsaved rules away.
        onInteractOutside={(e) => e.preventDefault()}
        data-testid="session-rules-dialog"
      >
        <DialogHeader>
          <DialogTitle>Session rules</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {repoUrl}
          </DialogDescription>
        </DialogHeader>

        <div className="-mx-6 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-1">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-semibold">
              Default policy
            </legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {POLICIES.map((option) => (
                <label
                  key={option.value}
                  className={cn(
                    'flex cursor-pointer items-start gap-2 rounded-md border p-3',
                    policy === option.value
                      ? 'border-primary bg-primary/5'
                      : 'border-border',
                  )}
                >
                  <input
                    type="radio"
                    name="session-policy"
                    className="mt-1"
                    checked={policy === option.value}
                    onChange={() => setPolicy(option.value)}
                    data-testid={`session-policy-${option.value}`}
                  />
                  <span>
                    <span className="block text-sm font-semibold">
                      {option.label}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {option.text}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">
              {rulesTitle}{' '}
              <span className="text-xs font-normal text-muted-foreground">
                {rulesText}
              </span>
            </h3>
            <ol className="flex flex-col gap-2">
              {rules.map((rule, index) => (
                <RuleCard
                  key={rule.id}
                  rule={rule}
                  number={index + 1}
                  policy={policy}
                  tagValues={tagValues}
                  problem={problems[index]}
                  editing={rule.id === editedRuleId}
                  onEdit={() => setEditedRuleId(rule.id)}
                  onChange={(root) =>
                    setRules(
                      rules.map((other) =>
                        other.id === rule.id
                          ? { ...rule, root, savedText: undefined }
                          : other,
                      ),
                    )
                  }
                  onRemove={() =>
                    setRules(rules.filter((other) => other.id !== rule.id))
                  }
                />
              ))}
            </ol>
            <div className="flex items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={rules.length >= MAX_RULES_PER_LINK}
                onClick={addRule}
                data-testid="session-rules-add"
              >
                + Add rule
              </Button>
              <p
                className="text-xs text-muted-foreground"
                data-testid="session-rules-tags-hint"
              >
                {rules.length >= MAX_RULES_PER_LINK
                  ? `A repository can have at most ${MAX_RULES_PER_LINK} rules.`
                  : tagValuesFailed
                    ? 'The tags of this repository could not be loaded; you can type your own keys and values.'
                    : tagValues && Object.keys(tagValues.tags).length === 0
                      ? 'No OTEL tags seen in this repository yet; you can type your own keys and values.'
                      : 'Keys and values are suggested from the OTEL tags seen in this repository; you can also type your own.'}
              </p>
            </div>
          </section>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-border pt-4">
          <div className="min-w-0 text-sm" data-testid="session-rules-preview">
            {firstProblem !== -1 ? (
              `Fix rule ${firstProblem + 1} to see how many sessions will be visible`
            ) : preview.data ? (
              <div
                className={cn(!previewIsCurrent && 'opacity-50')}
                aria-busy={!previewIsCurrent}
              >
                <p className="font-medium">
                  {preview.data.visible} of {preview.data.total} sessions will
                  be visible, {preview.data.visibleUntagged} of them untagged
                </p>
                <p className="text-xs text-muted-foreground">
                  Last 30 days, with the unsaved policy and rules above
                </p>
              </div>
            ) : preview.isError ? (
              'Could not count the visible sessions'
            ) : (
              'Counting sessions…'
            )}
            {saveError && !refused && (
              <p
                className="text-xs text-destructive"
                role="alert"
                data-testid="session-rules-save-error"
              >
                {saveError.message || 'Failed to save the rules'}
              </p>
            )}
          </div>
          <div className="flex shrink-0 gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!body || firstProblem !== -1 || save.isPending}
              onClick={() => body && save.mutate(body)}
              data-testid="session-rules-save"
            >
              {save.isPending ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
