import type { SelectorNode } from './view-selector-tree';
import {
  type ToolbarControl,
  type ToolbarControlsContext,
  toolbarControlsFor,
} from './toolbar-controls';

const CONTROL_LABELS: Record<ToolbarControl, string> = {
  'time-window': 'time window',
  'group-by': 'Group by',
  branches: 'branches',
  users: 'users',
  tags: 'tags',
  effort: 'effort',
  layout: 'layout',
};

const HEADING_CLASS =
  'mt-4 mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase';

interface Props {
  /** The highlighted item of the tree; null = nothing to explain. */
  node: SelectorNode | null;
  /** Users can be chosen in a team view only. */
  isTeamView: boolean;
}

/** Right side of the view selector popup: what the highlighted view or metric shows. */
export function ViewSelectorExplanation({ node, isTeamView }: Props) {
  return (
    <div
      data-testid="view-selector-explanation"
      className="h-full overflow-y-auto p-4 text-sm"
    >
      {node && <Explanation node={node} isTeamView={isTeamView} />}
    </div>
  );
}

function Explanation({
  node,
  isTeamView,
}: {
  node: SelectorNode;
  isTeamView: boolean;
}) {
  if (node.kind === 'group') {
    return (
      <>
        <div className="font-medium">{node.label}</div>
        <ul className="mt-2 flex flex-col gap-2">
          {node.children.map((view) => (
            <li key={view.id}>
              <div>{view.label}</div>
              <div className="text-xs text-muted-foreground">
                {view.description}
              </div>
            </li>
          ))}
        </ul>
      </>
    );
  }

  // What the view can work with, not what the toolbar shows right now: a control that is hidden
  // only because of the current grouping or an empty period still applies.
  const context: ToolbarControlsContext = {
    groupBy: 'none',
    hasBranches: true,
    hasTeamUsers: isTeamView,
  };
  return (
    <>
      <div className="font-medium">
        {node.kind === 'metric'
          ? `${node.viewLabel} › ${node.label}`
          : node.label}
      </div>
      <p className="mt-1">{node.explain.shows}</p>
      <div className={HEADING_CLASS}>Answers</div>
      <ul className="list-disc pl-4">
        {node.explain.questions.map((question) => (
          <li key={question}>{question}</li>
        ))}
      </ul>
      <div className={HEADING_CLASS}>How to read it</div>
      <p>{node.explain.howToRead}</p>
      <div className={HEADING_CLASS}>Works with</div>
      <ul
        data-testid="view-selector-controls"
        className="flex flex-wrap gap-1.5"
      >
        {toolbarControlsFor(node.view, context).map((control) => (
          <li
            key={control}
            className="rounded border border-border bg-muted px-1.5 py-0.5 text-xs"
          >
            {CONTROL_LABELS[control]}
          </li>
        ))}
      </ul>
    </>
  );
}
