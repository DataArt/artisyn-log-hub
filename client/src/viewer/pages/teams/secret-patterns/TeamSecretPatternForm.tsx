import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Loader2, Plus, X, XCircle } from 'lucide-react';
import {
  SecretPatternRejectedError,
  type SecretPatternApi,
} from '../../../api';
import type {
  SecretSeverity,
  TeamPatternExampleResult,
  TeamSecretPatternInput,
  TeamSecretPatternRow,
} from '../../../../models/secrets';
import { useDebounce } from '../../../hooks/useDebounce';
import { Button } from '../../../ui/button';
import { cn } from '../../../lib/cn';
import { SECRET_SEVERITIES } from '../../repository/secrets/secret-ui';
import { PATTERN_TEMPLATES, patternErrorText } from './secret-pattern-copy';

const inputCls =
  'rounded border border-border bg-background px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-ring';

interface Props {
  /** The team or repository routes the dry run and save go to. */
  api: SecretPatternApi;
  /** The pattern being edited; absent for a new one. */
  pattern?: TeamSecretPatternRow;
  onDone: () => void;
}

function ExampleList({
  label,
  values,
  results,
  expected,
  onChange,
  testId,
}: {
  label: string;
  values: string[];
  results: TeamPatternExampleResult[];
  expected: 'match' | 'no-match';
  onChange: (next: string[]) => void;
  testId: string;
}) {
  const mine = results.filter((r) => r.expected === expected);
  return (
    <div className="flex flex-col gap-1">
      {values.map((v, i) => {
        const r = mine.find((x) => x.example === v);
        const pass = r ? r.matched === (expected === 'match') : undefined;
        return (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <span className="w-28 shrink-0 text-xs text-muted-foreground">
              {label}
            </span>
            <input
              className={cn(inputCls, 'min-w-0 flex-1 font-mono')}
              value={v}
              data-testid={`${testId}-input`}
              onChange={(e) =>
                onChange(values.map((x, j) => (j === i ? e.target.value : x)))
              }
            />
            <button
              type="button"
              aria-label="Remove example"
              className="rounded p-1 text-muted-foreground hover:bg-accent"
              onClick={() => onChange(values.filter((_, j) => j !== i))}
            >
              <X className="size-3.5" />
            </button>
            {r && v.trim() !== '' && (
              <span
                data-testid={`${testId}-result`}
                className={cn(
                  'text-xs',
                  pass ? 'text-emerald-700' : 'text-red-700',
                )}
              >
                {pass ? '✓' : '✗'}{' '}
                {r.matched
                  ? `matched${r.mask ? ` · mask ${r.mask}` : ''}`
                  : 'no match'}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Add / edit form of a team or repository secret pattern (FR-2b, wireframe
 * `secret-audit-team-patterns.svg`): name, regex, severity and examples. Every edit runs the
 * server's dry-run check (safety check + examples, masks only); Save is blocked while it fails,
 * and the server checks again on save.
 */
export function TeamSecretPatternForm({ api, pattern, onDone }: Props) {
  const [name, setName] = useState(pattern?.name ?? '');
  const [regex, setRegex] = useState(pattern?.regex ?? '');
  const [severity, setSeverity] = useState<SecretSeverity>(
    SECRET_SEVERITIES.find((s) => s === pattern?.severity) ?? 'high',
  );
  const [examplesMatch, setExamplesMatch] = useState<string[]>(
    pattern?.examplesMatch.length ? pattern.examplesMatch : [''],
  );
  const [examplesNoMatch, setExamplesNoMatch] = useState<string[]>(
    pattern?.examplesNoMatch ?? [],
  );

  const input: TeamSecretPatternInput = {
    name: name.trim(),
    regex,
    severity,
    examplesMatch: examplesMatch.filter((e) => e.trim() !== ''),
    examplesNoMatch: examplesNoMatch.filter((e) => e.trim() !== ''),
  };
  const debounced = useDebounce(input, 400);
  const test = useQuery({
    queryKey: ['secrets', 'pattern-test', api.key, JSON.stringify(debounced)],
    // The dry run needs a name; the real one is checked on save.
    queryFn: () =>
      api.test({
        ...debounced,
        name: debounced.name || 'test',
      }),
    enabled: debounced.regex.trim() !== '',
    retry: false,
    staleTime: Infinity,
  });

  const save = useMutation({
    mutationFn: () => api.save(input, pattern?.id),
    onSuccess: onDone,
  });

  const rejected =
    save.error instanceof SecretPatternRejectedError ? save.error : null;
  const results = rejected?.results.length
    ? rejected.results
    : (test.data?.results ?? []);
  const inSync = JSON.stringify(input) === JSON.stringify(debounced);
  const canSave =
    input.name !== '' &&
    input.examplesMatch.length > 0 &&
    inSync &&
    test.data?.ok === true &&
    !save.isPending;

  return (
    <div
      className="flex flex-col gap-3 rounded-md border border-border p-3"
      data-testid="secret-pattern-form"
    >
      <div className="text-sm font-medium">
        {pattern ? `Edit pattern “${pattern.name}”` : 'New pattern'}
      </div>
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">Name</span>
          <input
            className={cn(inputCls, 'w-56')}
            value={name}
            maxLength={120}
            data-testid="secret-pattern-name"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="flex min-w-72 flex-1 flex-col gap-1 text-xs">
          <span className="text-muted-foreground">Regex</span>
          <input
            className={cn(inputCls, 'font-mono')}
            value={regex}
            maxLength={1000}
            data-testid="secret-pattern-regex"
            onChange={(e) => setRegex(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">Severity</span>
          <select
            className={inputCls}
            value={severity}
            data-testid="secret-pattern-severity"
            onChange={(e) =>
              setSeverity(
                SECRET_SEVERITIES.find((s) => s === e.target.value) ?? 'high',
              )
            }
          >
            {SECRET_SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="text-xs" data-testid="secret-pattern-check">
        {regex.trim() === '' ? (
          <span className="text-muted-foreground">
            Type a regex to check it.
          </span>
        ) : test.isFetching || !inSync ? (
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <Loader2 className="size-3 animate-spin" /> checking…
          </span>
        ) : test.error ? (
          <span className="text-destructive">Error</span>
        ) : test.data?.ok ? (
          <span className="inline-flex items-center gap-1 text-emerald-700">
            <CheckCircle2 className="size-3.5" /> safe: no nested quantifiers,
            no backreferences; every example behaves as expected
          </span>
        ) : test.data ? (
          <span className="inline-flex items-center gap-1 text-red-700">
            <XCircle className="size-3.5" /> {patternErrorText(test.data.error)}
          </span>
        ) : null}
      </div>

      <div className="flex flex-col gap-1">
        <div className="text-xs text-muted-foreground">
          Examples (made-up fakes, never real keys) — checked on every edit.{' '}
          {api.scope === 'team'
            ? 'Members of the team see them.'
            : "Team members who open this repository's settings see them."}
        </div>
        <ExampleList
          label="must match"
          values={examplesMatch}
          results={results}
          expected="match"
          onChange={setExamplesMatch}
          testId="secret-pattern-match"
        />
        <ExampleList
          label="must not match"
          values={examplesNoMatch}
          results={results}
          expected="no-match"
          onChange={setExamplesNoMatch}
          testId="secret-pattern-nomatch"
        />
        <div className="flex gap-2">
          <Button
            size="xs"
            variant="ghost"
            onClick={() => setExamplesMatch([...examplesMatch, ''])}
          >
            <Plus /> must match
          </Button>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => setExamplesNoMatch([...examplesNoMatch, ''])}
          >
            <Plus /> must not match
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted-foreground">
          Ready examples (click to copy into Regex):
        </span>
        {PATTERN_TEMPLATES.map((t) => (
          <button
            key={t.label}
            type="button"
            title={t.label}
            data-testid="secret-pattern-template"
            className="rounded px-1.5 py-0.5 font-mono ring-1 ring-border hover:bg-accent"
            onClick={() => setRegex(t.regex)}
          >
            {t.regex}
          </button>
        ))}
      </div>

      {save.error && (
        <p
          className="text-xs text-destructive"
          data-testid="secret-pattern-save-error"
        >
          {rejected ? patternErrorText(rejected.code) : 'Error'}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={!canSave}
          data-testid="secret-pattern-save"
          onClick={() => save.mutate()}
        >
          {api.scope === 'team'
            ? 'Save & re-scan team sessions'
            : 'Save & re-scan this repository'}
        </Button>
        <Button size="sm" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <span className="text-xs text-muted-foreground">
          Save is blocked while any example fails or the regex is unsafe.
        </span>
      </div>
    </div>
  );
}
