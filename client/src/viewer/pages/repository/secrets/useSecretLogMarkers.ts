import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { SessionSecretFinding } from '../../../../models/secrets';
import type { PromptTurn } from '../session-log/types';
import { useSessionParts } from '../session-parts/SessionPartsContext';
import type { SecretLogMarkers } from './SecretLogMarkersContext';
import {
  useSessionSecretsQuery,
  useSessionSecretsScope,
} from './SessionSecretsContext';
import { resolveFindingTurns } from './secret-finding-turns';
import { SECRET_LINE_PARAM, secretLineKey } from './secret-ui';
import { useSecretOkActions } from './useSecretOkActions';

interface Input {
  /** The rendered (non system-only) root turns. */
  turns: PromptTurn[];
  mainLogs: readonly Record<string, unknown>[] | undefined;
  subagentLogsMap: Map<string, Record<string, unknown>[]>;
  agentParentMap: Map<string, string | null>;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
}

/** Wait for the `tu` deep link's turn scroll before scrolling to the marker itself. */
const AFTER_TURN_SCROLL_MS = 60;

/**
 * Scroll only the log container so `el` sits at its top or centre. `scrollIntoView` would also
 * scroll every scrollable ancestor — the page shell included — and shift the whole UI up.
 */
function scrollWithin(
  container: HTMLDivElement,
  el: Element,
  align: 'start' | 'center',
): void {
  const offset =
    el.getBoundingClientRect().top - container.getBoundingClientRect().top;
  const shift =
    align === 'center'
      ? offset -
        (container.clientHeight - el.getBoundingClientRect().height) / 2
      : offset;
  container.scrollTop += shift;
}

function scrollToFinding(
  container: HTMLDivElement | null,
  findingKey: string,
  turn: number | undefined,
): void {
  if (!container) return;
  const marker = container.querySelector(
    `[data-secret-finding="${CSS.escape(findingKey)}"]`,
  );
  if (marker) {
    scrollWithin(container, marker, 'center');
    return;
  }
  const turnEl =
    turn === undefined
      ? null
      : container.querySelector(`[data-turn-index="${turn}"]`);
  if (turnEl) scrollWithin(container, turnEl, 'start');
}

/**
 * The Logs view's secret markers (FR-17) for the session owner: the session findings
 * (`GET /sessions/:id/secrets`, shared with the tab bar), placed on the rendered turns, plus the
 * strip's focus and the `sline=<logId>:<line>` deep link of the Secrets tab and the repo report,
 * which focuses that finding once and is then dropped from the URL. Null for anyone else.
 */
export function useSecretLogMarkers({
  turns,
  mainLogs,
  subagentLogsMap,
  agentParentMap,
  scrollContainerRef,
}: Input): SecretLogMarkers | null {
  const scope = useSessionSecretsScope();
  const isOwner = scope?.isOwner === true;
  const query = useSessionSecretsQuery(scope?.sessionId ?? '', isOwner);
  const ok = useSecretOkActions(scope?.repoId ?? 0, scope?.teamId);
  const { requestAll, allLoaded } = useSessionParts();
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const sline = searchParams.get(SECRET_LINE_PARAM);

  const raw = query.data?.findings;
  const turnOf = useMemo(
    () =>
      raw === undefined
        ? new Map<string, number>()
        : resolveFindingTurns(
            raw,
            turns,
            mainLogs ?? [],
            subagentLogsMap,
            agentParentMap,
          ),
    [raw, turns, mainLogs, subagentLogsMap, agentParentMap],
  );

  const findings = useMemo(() => {
    const list = [...(raw ?? [])];
    const turnRank = (f: SessionSecretFinding) =>
      turnOf.get(f.findingKey) ?? Number.MAX_SAFE_INTEGER;
    list.sort(
      (a, b) =>
        turnRank(a) - turnRank(b) || a.logId - b.logId || a.line - b.line,
    );
    return list;
  }, [raw, turnOf]);

  const { byTurn, byToolUse } = useMemo(() => {
    const t = new Map<number, SessionSecretFinding[]>();
    const u = new Map<string, SessionSecretFinding[]>();
    for (const f of findings) {
      const turn = turnOf.get(f.findingKey);
      if (turn !== undefined) t.set(turn, [...(t.get(turn) ?? []), f]);
      if (f.toolUseId) u.set(f.toolUseId, [...(u.get(f.toolUseId) ?? []), f]);
    }
    return { byTurn: t, byToolUse: u };
  }, [findings, turnOf]);

  const focus = useCallback(
    (findingKey: string) => {
      setFocusedKey(findingKey);
      // A finding in a sub-agent transcript is placed only once every part is loaded.
      if (!turnOf.has(findingKey) && !allLoaded) void requestAll();
      const turn = turnOf.get(findingKey);
      window.setTimeout(
        () => scrollToFinding(scrollContainerRef.current, findingKey, turn),
        AFTER_TURN_SCROLL_MS,
      );
    },
    [turnOf, allLoaded, requestAll, scrollContainerRef],
  );

  // The `sline` deep link: load every part (the line may be in a sub-agent), focus, drop it.
  const slineLoadRequested = useRef<string | null>(null);
  useEffect(() => {
    if (sline === null || !isOwner || raw === undefined) return;
    if (!allLoaded) {
      if (slineLoadRequested.current !== sline) {
        slineLoadRequested.current = sline;
        void requestAll();
      }
      return;
    }
    if (turns.length === 0) return;
    const target = raw.find((f) => secretLineKey(f) === sline);
    if (target) focus(target.findingKey);
    setSearchParams(
      (prev) => {
        if (!prev.has(SECRET_LINE_PARAM)) return prev;
        const next = new URLSearchParams(prev);
        next.delete(SECRET_LINE_PARAM);
        return next;
      },
      { replace: true },
    );
  }, [
    sline,
    isOwner,
    raw,
    allLoaded,
    requestAll,
    turns.length,
    focus,
    setSearchParams,
  ]);

  if (!isOwner || scope === null || findings.length === 0) return null;
  return {
    findings,
    byTurn,
    byToolUse,
    focusedKey,
    focus,
    ok,
    repoId: scope.repoId,
    teamId: scope.teamId,
    repo: query.data?.repo ?? null,
  };
}
