/**
 * `#/embed/live` (2026-12-19 vscode-extension): the Live view as a bare page for the VS Code
 * extension's Live view frame — the Live modal's workspace (tree, KPIs, details and polling)
 * with no Dialog, top nav or app shell. It fills the frame and stacks the tree above the details
 * and the view when the frame is narrower than `LIVE_EMBED_STACK_WIDTH_PX`.
 *
 * Embed contract: a link click inside the page posts `open` (see `useOpenLiveTarget`) instead of
 * navigating in the frame, and a change of the selected node posts `selection` with the node's
 * repository id. Lives in the repository-tabs lazy chunk, next to `LiveModal`.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { OtelLiveResponse } from '../../models/otel-live';
import { postEmbedMessage } from '../lib/embed-mode';
import { LIVE_EMBED_STACK_WIDTH_PX } from './live.constants';
import { LiveWorkspace } from './LiveWorkspace';

/** The repository id of the selected node; null for home, a team or a node without one. */
function selectedRepoId(res: OtelLiveResponse): number | null {
  const node =
    res.nodes.find((n) => n.key === res.selected) ??
    res.view.breakdown.find((n) => n.key === res.selected);
  return node?.repoId ?? null;
}

/** `tree=0`: the extension shows the tree natively and frames one node's view (no tree pane). */
export const EMBED_LIVE_TREE_PARAM = 'tree';

export function EmbedLivePage() {
  const [searchParams] = useSearchParams();
  const hideTree = searchParams.get(EMBED_LIVE_TREE_PARAM) === '0';
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [stacked, setStacked] = useState(
    () => window.innerWidth < LIVE_EMBED_STACK_WIDTH_PX,
  );

  useEffect(() => {
    const el = rootRef.current;
    if (el === null) return;
    const observer = new ResizeObserver(([entry]) => {
      setStacked(entry.contentRect.width < LIVE_EMBED_STACK_WIDTH_PX);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // `selection` once per change of the selected node or its repository.
  const lastSelection = useRef<{ key: string; repoId: number | null } | null>(
    null,
  );
  const onResponse = useCallback((res: OtelLiveResponse) => {
    const repoId = selectedRepoId(res);
    const prev = lastSelection.current;
    if (prev !== null && prev.key === res.selected && prev.repoId === repoId) {
      return;
    }
    lastSelection.current = { key: res.selected, repoId };
    postEmbedMessage({ type: 'selection', repoId });
  }, []);

  return (
    <div
      ref={rootRef}
      className="flex h-screen flex-col overflow-hidden bg-background text-foreground font-sans"
      data-testid="embed-live"
    >
      <LiveWorkspace
        stacked={stacked && !hideTree}
        hideTree={hideTree}
        onResponse={onResponse}
      />
    </div>
  );
}
