import { Link } from 'react-router-dom';
import { Info } from 'lucide-react';
import type {
  FirstSeenElsewhere,
  SecretValueContext,
} from '../../../../models/secrets';
import { JwtDecodeButton } from './JwtDecodeButton';
import { ContextChip } from './SecretDiagnosis';
import { repoDisplayOf, sessionHref } from './secret-ui';
import { maskParts, maskSentence, ruleInfo } from './secret-rule-info';

/**
 * What the rule means: an (i) icon whose tooltip is the explanation, and an expandable
 * "What is this?" line with the same text, then the raw rule id small and muted.
 */
export function RuleExplainer({
  ruleId,
  raw,
}: {
  ruleId: string;
  /** Extra raw ids shown muted next to the rule id (source, status letters). */
  raw?: string | null;
}) {
  const info = ruleInfo(ruleId);
  return (
    <details
      className="group mt-0.5 text-[11px]"
      data-testid="secret-rule-explainer"
    >
      <summary className="inline-flex cursor-pointer items-center gap-1 text-primary hover:underline">
        <Info className="size-3" aria-hidden />
        <span title={info.about}>What is this? {info.title}</span>
      </summary>
      <p
        className="mt-0.5 max-w-prose text-muted-foreground"
        data-testid="secret-rule-about"
      >
        {info.about}
      </p>
      <p className="font-mono text-[10px] text-muted-foreground/80">
        rule {ruleId}
        {raw ? ` · ${raw}` : ''}
      </p>
    </details>
  );
}

/**
 * A link to where a repeated value was first seen ("Open the first sighting ↗"): the caller's own
 * session in its repository. Nothing when the place is unknown.
 */
export function FirstSeenLink({
  first,
}: {
  first: FirstSeenElsewhere | null | undefined;
}) {
  if (!first || first.repoId === null || !first.sessionId) return null;
  return (
    <Link
      to={sessionHref(first.repoId, undefined, first.sessionId)}
      className="text-[11px] text-primary hover:underline"
      data-testid="secret-first-seen-link"
      title={`session ${first.sessionId}`}
    >
      Open the first sighting in {repoDisplayOf(first.repoUrl)} ↗
    </Link>
  );
}

/**
 * The compact "Which key" cell: line 1 the mask (`ATAT…9D` · 192 chars, or "too short to show —
 * N chars") with the key/context chip and Decode; line 2, muted, the key ID and in how many places
 * it was seen. Everything else (the mask in words, the stored mask, "same key = same ID") is in
 * the tooltip; the list of those places lives in the expanded occurrences.
 */
export function KeyCell({
  mask,
  secretId,
  places,
  context,
}: {
  mask: string;
  secretId: string | null;
  /** How many findings hold this value in the view (1 = only here). */
  places: number;
  context: SecretValueContext | null | undefined;
}) {
  const parts = maskParts(mask);
  const short = /\(len (\d+)\)$/.exec(mask);
  const tooltip = [
    maskSentence(mask).replace(/`/g, ''),
    `Stored mask: ${mask} — Log Hub never stores the value.`,
    secretId
      ? 'Key ID: derived from the value with a server-only key; the same key always has the same ID.'
      : null,
  ]
    .filter((x) => x)
    .join('\n');
  return (
    <div className="text-xs" title={tooltip} data-testid="secret-key-cell">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
        {parts ? (
          <span data-testid="secret-mask-explained">
            <code className="rounded bg-muted px-1 font-mono">
              {parts.head}…{parts.tail}
            </code>{' '}
            · {parts.len} chars
          </span>
        ) : (
          <span data-testid="secret-mask-explained">
            {short ? `too short to show — ${short[1]} chars` : mask}
          </span>
        )}
        {/* The stored mask for screen readers and text search; sighted users get the tooltip. */}
        <span className="sr-only">stored mask {mask}</span>
        <ContextChip context={context} />
        <JwtDecodeButton context={context} />
      </div>
      {secretId !== null && (
        <div
          className="text-[11px] text-muted-foreground"
          data-testid="secret-key-identity"
        >
          ID <span className="font-mono">{secretId.slice(0, 8)}</span>
          {places > 1 && ` · seen in ${places} places`}
        </div>
      )}
    </div>
  );
}
