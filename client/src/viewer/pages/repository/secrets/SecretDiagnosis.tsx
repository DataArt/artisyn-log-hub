import type { SecretValueContext } from '../../../../models/secrets';
import {
  contextChipText,
  foundIn,
  type DiagnosisOccurrence,
} from './secret-ui';

/** Text whose `backtick` parts are code spans (file names, commands, keys). */
export function CodeSpans({ text }: { text: string }) {
  return (
    <>
      {text.split('`').map((part, i) =>
        i % 2 === 1 ? (
          <code
            key={i}
            className="break-words rounded bg-muted px-1 font-mono text-[0.9em]"
          >
            {part}
          </code>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

/** The plain-language line of a finding (`secretDiagnosis`). */
export function SecretDiagnosisLine({ text }: { text: string }) {
  return (
    <p className="text-sm leading-snug" data-testid="secret-diagnosis">
      <CodeSpans text={text} />
    </p>
  );
}

/** The `accountId · 24 hex` chip next to a mask; nothing without a stored context. */
export function ContextChip({
  context,
}: {
  context: SecretValueContext | null | undefined;
}) {
  const text = contextChipText(context);
  if (text === null) return null;
  return (
    <span
      className="ml-1 inline-block whitespace-nowrap rounded bg-slate-50 px-1 font-mono text-[11px] text-slate-600 ring-1 ring-slate-200"
      data-testid="secret-context-chip"
      title="What the value was assigned to and what it looks like (never the value)"
    >
      {text}
    </span>
  );
}

/** The "Found in" cell: a short command (whole one in a disclosure), a file name, the prompt… */
export function FoundInCell({
  occurrence,
  category,
}: {
  occurrence: DiagnosisOccurrence;
  category?: string;
}) {
  const f = foundIn(occurrence, category);
  return (
    <div className="text-muted-foreground" data-testid="secret-found-in">
      {f.label}
      {f.code !== undefined && f.code !== '' && (
        <code className="ml-1 font-mono text-foreground [overflow-wrap:anywhere]">
          {f.code}
        </code>
      )}
      {f.full !== undefined && (
        <details className="mt-0.5">
          <summary className="cursor-pointer text-[11px]">
            whole command
          </summary>
          <code className="font-mono text-foreground [overflow-wrap:anywhere]">
            {f.full}
          </code>
        </details>
      )}
    </div>
  );
}
