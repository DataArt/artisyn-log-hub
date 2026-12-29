import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useOpenAllViews } from '../../../hooks/useAllViewsShortcut';
import {
  flattenViewTree,
  type GroupNode,
  type MetricNode,
  type SelectorNode,
  type SelectorRow,
  type ViewNode,
  viewNodeId,
} from './view-selector-tree';
import { filterViewTree } from './view-tree-filter';
import { ViewSelectorExplanation } from './ViewSelectorExplanation';

interface Props {
  tree: readonly GroupNode[];
  /** The view or metric on screen now. */
  currentNode: ViewNode | MetricNode;
  isTeamView: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  /** A metric, or a view without metrics, was chosen: apply it and close. */
  onChoose: (node: ViewNode | MetricNode) => void;
}

/**
 * Content of the view selector popup: filter, tree, explanation and footer. DOM focus stays in the
 * filter field; the highlighted row is its `aria-activedescendant`, so typing and the arrow keys
 * work together.
 */
export function ViewSelectorPopup({
  tree,
  currentNode,
  isTeamView,
  inputRef,
  onChoose,
}: Props) {
  const [query, setQuery] = useState('');
  const [highlightedId, setHighlightedId] = useState<string | null>(
    currentNode.id,
  );
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(
    new Map(),
  );
  const listRef = useRef<HTMLDivElement>(null);
  const treeId = useId();
  const openAllViews = useOpenAllViews();

  const filter = useMemo(() => filterViewTree(tree, query), [tree, query]);
  const currentViewId = viewNodeId(currentNode.view);
  const rows = useMemo(
    () =>
      flattenViewTree(
        tree,
        filter.visible,
        (node) =>
          toggled.get(node.id) ??
          (node.kind === 'group' ||
            node.id === currentViewId ||
            filter.expanded.has(node.id)),
      ),
    [tree, filter, toggled, currentViewId],
  );
  const activeIndex = rows.findIndex((r) => r.node.id === highlightedId);
  const activeRow = activeIndex === -1 ? null : rows[activeIndex];

  // Keeps the highlighted row in view: when it changes, and when the list gets its final height
  // after the popup was positioned. Scrolls the list only: `scrollIntoView` would also scroll the
  // page while the popup is not positioned yet.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const keepInView = () => {
      const row = list.querySelector<HTMLElement>('[data-highlighted="true"]');
      if (!row) return;
      const bottom = row.offsetTop + row.offsetHeight;
      if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
      else if (bottom > list.scrollTop + list.clientHeight)
        list.scrollTop = bottom - list.clientHeight;
    };
    keepInView();
    const observer = new ResizeObserver(keepInView);
    observer.observe(list);
    return () => observer.disconnect();
  }, [activeIndex]);

  function handleQueryChange(next: string) {
    setQuery(next);
    setToggled(new Map());
    setHighlightedId(
      next.trim() === ''
        ? currentNode.id
        : filterViewTree(tree, next).firstMatch,
    );
  }

  function toggle(node: SelectorNode, isOpen: boolean) {
    setToggled((prev) => new Map(prev).set(node.id, isOpen));
  }

  /** A group or a view with metrics only opens or closes: the screen changes on a real choice. */
  function activate({ node, isOpen }: SelectorRow) {
    setHighlightedId(node.id);
    if (node.kind === 'group' || (node.kind === 'view' && node.children))
      toggle(node, !isOpen);
    else onChoose(node);
  }

  function moveTo(index: number) {
    const row = rows[Math.min(Math.max(index, 0), rows.length - 1)];
    if (row) setHighlightedId(row.node.id);
  }

  function handleKeyDown(e: KeyboardEvent) {
    // An Enter that confirms an input method composition is not a choice.
    if (e.nativeEvent.isComposing) return;
    // Arrows with a modifier keep their text-editing meaning in the filter field.
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    switch (e.key) {
      case 'ArrowDown':
        moveTo(activeIndex + 1);
        break;
      case 'ArrowUp':
        moveTo(activeIndex - 1);
        break;
      case 'ArrowRight':
        if (!activeRow?.isExpandable) break;
        if (activeRow.isOpen) moveTo(activeIndex + 1);
        else toggle(activeRow.node, true);
        break;
      case 'ArrowLeft':
        if (!activeRow) break;
        if (activeRow.isOpen) toggle(activeRow.node, false);
        else if (activeRow.parentId) setHighlightedId(activeRow.parentId);
        break;
      case 'Enter':
        if (activeRow) activate(activeRow);
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  const rowId = (index: number) => `${treeId}-row-${index}`;

  return (
    <div className="flex max-h-(--radix-popover-content-available-height) flex-col">
      <label className="flex shrink-0 items-center gap-2 border-b border-border px-3">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label="Filter views and metrics"
          aria-expanded
          aria-haspopup="tree"
          aria-controls={treeId}
          aria-activedescendant={activeRow ? rowId(activeIndex) : undefined}
          autoComplete="off"
          data-testid="view-selector-filter"
          value={query}
          onChange={(e) => handleQueryChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder='Filter views and metrics… (e.g. "mcp", "cost per line", "images")'
          className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </label>

      <div className="grid min-h-0 shrink basis-[26rem] grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        {/* `relative`: the rows' offsetTop is measured from this box. */}
        <div
          ref={listRef}
          className="relative overflow-y-auto border-r border-border p-1"
        >
          <div id={treeId} role="tree" aria-label="Analytics views">
            {rows.map((row, index) => (
              <ViewSelectorRow
                key={row.node.id}
                id={rowId(index)}
                row={row}
                isHighlighted={index === activeIndex}
                isCurrent={row.node.id === currentNode.id}
                onHighlight={() => setHighlightedId(row.node.id)}
                onActivate={() => activate(row)}
              />
            ))}
          </div>
          {rows.length === 0 && (
            <p
              role="status"
              className="px-2 py-1.5 text-sm break-words text-muted-foreground"
            >
              No views match &quot;{query.trim()}&quot;
            </p>
          )}
        </div>
        <ViewSelectorExplanation
          node={activeRow?.node ?? null}
          isTeamView={isTeamView}
        />
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border px-3 py-2 text-xs text-muted-foreground">
        <span>↑ ↓ move · → ← expand / collapse · Enter select · Esc close</span>
        <button
          type="button"
          data-testid="view-selector-all-views"
          onClick={openAllViews}
          className="text-primary hover:underline"
        >
          All views (Ctrl+K)
        </button>
      </div>
    </div>
  );
}

interface RowProps {
  id: string;
  row: SelectorRow;
  isHighlighted: boolean;
  isCurrent: boolean;
  onHighlight: () => void;
  onActivate: () => void;
}

function ViewSelectorRow({
  id,
  row: { node, depth, isExpandable, isOpen },
  isHighlighted,
  isCurrent,
  onHighlight,
  onActivate,
}: RowProps) {
  const Chevron = isOpen ? ChevronDown : ChevronRight;
  return (
    <div
      id={id}
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={isExpandable ? isOpen : undefined}
      aria-selected={isHighlighted}
      aria-current={isCurrent || undefined}
      data-testid={`view-selector-item-${node.id}`}
      data-highlighted={isHighlighted}
      // Mouse move, not mouse enter: a row that scrolls under a resting pointer must not take
      // the highlight from the keyboard.
      onMouseMove={onHighlight}
      // Keeps the focus in the filter field.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onActivate}
      className={cn(
        'flex cursor-pointer items-center gap-1 rounded-sm py-1 pr-2 text-sm select-none',
        node.kind === 'group' &&
          'text-xs font-medium tracking-wide text-muted-foreground uppercase',
        isCurrent && 'font-medium text-primary',
        isHighlighted && 'bg-accent',
      )}
      style={{ paddingLeft: `${depth * 14 + 4}px` }}
    >
      <span className="flex w-4 shrink-0 justify-center text-muted-foreground">
        {isExpandable && <Chevron className="size-3.5" aria-hidden />}
      </span>
      <span className="min-w-0 break-words">{node.label}</span>
    </div>
  );
}
