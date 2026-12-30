import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/popover';
import type { AnalyticsState } from './analytics-state';
import type { FilesMetricDef } from './metrics';
import { buildViewTree } from './view-selector-tree';
import { ViewSelectorPopup } from './ViewSelectorPopup';

interface Props {
  view: AnalyticsState['view'];
  /** The metric on screen; undefined for a view without metrics. */
  metric: string | undefined;
  filesMetrics: readonly FilesMetricDef[];
  isTeamView: boolean;
  /** Set when a view was chosen: the button takes the focus back after the remount it causes. */
  returnFocusRef: RefObject<boolean>;
  /** `metric` is undefined for a view without metrics. */
  onSelect: (view: AnalyticsState['view'], metric?: string) => void;
}

/** The view selector of the Analytics toolbar: one button for the view and its metric. */
export function AnalyticsViewSelector({
  view,
  metric,
  filesMetrics,
  isTeamView,
  returnFocusRef,
  onSelect,
}: Props) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!returnFocusRef.current) return;
    returnFocusRef.current = false;
    triggerRef.current?.focus();
  }, [returnFocusRef]);

  const tree = useMemo(() => buildViewTree(filesMetrics), [filesMetrics]);
  const viewNode = tree
    .flatMap((group) => group.children)
    .find((node) => node.view === view);
  const metricNode = viewNode?.children?.find((node) => node.metric === metric);
  const currentNode = metricNode ?? viewNode;
  if (!viewNode || !currentNode) return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          data-testid="analytics-view-selector"
          className="flex h-9 max-w-full items-center gap-2 rounded-md border border-input bg-background px-3 text-sm shadow-xs hover:bg-accent/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="truncate">
            {viewNode.label}
            {metricNode && ` › ${metricNode.label}`}
          </span>
          <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
            Select…
            <ChevronDown className="size-4 opacity-50" aria-hidden />
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={8}
        aria-label="Select a view"
        data-testid="view-selector-popup"
        className="w-[min(820px,calc(100vw-1rem))] border-border p-0"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          inputRef.current?.focus({ preventScroll: true });
        }}
      >
        <ViewSelectorPopup
          tree={tree}
          currentNode={currentNode}
          isTeamView={isTeamView}
          inputRef={inputRef}
          onChoose={(node) => {
            setOpen(false);
            if (node.view !== view) returnFocusRef.current = true;
            onSelect(
              node.view,
              node.kind === 'metric' ? node.metric : undefined,
            );
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
