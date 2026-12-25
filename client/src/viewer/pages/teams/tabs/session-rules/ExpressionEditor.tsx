/** The expression constructor of one rule: rows of terms and nested groups with their joiners. */
import { X } from 'lucide-react';
import type { SessionRulesTagValues } from '../../../../../models/teams';
import { Button } from '../../../../ui/button';
import { Toggle } from '../../../../ui/toggle';
import {
  blankGroup,
  blankTerm,
  type DraftNode,
  type GroupDraft,
  seenValues,
  type TermDraft,
  whyKeyNeverStored,
  whyValueNeverStored,
} from './rule-draft';
import { TagPicker } from './TagPicker';

interface EditorContext {
  tagValues: SessionRulesTagValues | undefined;
  /** The term with a missing key or value. */
  invalidTermId: number | undefined;
}

interface GroupItemsProps extends EditorContext {
  group: GroupDraft;
  onChange: (group: GroupDraft) => void;
  /** Shown after "+ Term" and "+ Group". */
  extraAction?: React.ReactNode;
}

export function GroupItems({
  group,
  onChange,
  extraAction,
  ...context
}: GroupItemsProps) {
  /** Puts `nodes` in the place of one item: a changed item, none, or those of an ungrouped one. */
  function replaceItem(id: number, nodes: DraftNode[]) {
    onChange({
      ...group,
      items: group.items.flatMap((item) => (item.id === id ? nodes : [item])),
    });
  }

  return (
    <div className="flex flex-col gap-2">
      {group.items.map((item, index) => {
        const props = {
          ...context,
          onReplace: (nodes: DraftNode[]) => replaceItem(item.id, nodes),
        };
        return (
          <div key={item.id} className="flex items-start gap-2">
            <div className="w-16 shrink-0">
              {index > 0 && (
                <select
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={group.op}
                  onChange={(e) =>
                    onChange({
                      ...group,
                      op: e.target.value === 'or' ? 'or' : 'and',
                    })
                  }
                  aria-label="Joined with"
                  title="Joins all terms of this group"
                  data-testid="rule-joiner"
                >
                  <option value="and">and</option>
                  <option value="or">or</option>
                </select>
              )}
            </div>
            {item.kind === 'term' ? (
              <TermRow
                {...props}
                term={item}
                removable={group.items.length > 1}
              />
            ) : (
              <NestedGroup {...props} group={item} />
            )}
          </div>
        );
      })}
      <div className="ml-18 flex gap-2">
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() =>
            onChange({ ...group, items: [...group.items, blankTerm()] })
          }
          data-testid="rule-add-term"
        >
          + Term
        </Button>
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() =>
            onChange({
              ...group,
              items: [...group.items, blankGroup(group.op)],
            })
          }
          data-testid="rule-add-group"
        >
          + Group
        </Button>
        {extraAction}
      </div>
    </div>
  );
}

interface ItemProps extends EditorContext {
  onReplace: (nodes: DraftNode[]) => void;
}

function NotToggle({
  negated,
  onChange,
}: {
  negated: boolean;
  onChange: (negated: boolean) => void;
}) {
  return (
    <Toggle
      variant="outline"
      size="sm"
      className="font-normal text-muted-foreground data-[state=on]:border-primary data-[state=on]:font-medium data-[state=on]:text-foreground"
      pressed={negated}
      onPressedChange={onChange}
      data-testid="rule-not"
    >
      not
    </Toggle>
  );
}

function NestedGroup({
  group,
  onReplace,
  ...context
}: ItemProps & { group: GroupDraft }) {
  return (
    <div
      className="min-w-0 flex-1 rounded-md border border-border bg-background p-2"
      data-testid="rule-group"
    >
      <div className="mb-2 flex items-center gap-2">
        <NotToggle
          negated={group.negated}
          onChange={(negated) => onReplace([{ ...group, negated }])}
        />
        <span className="text-xs text-muted-foreground">Group</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Remove group"
          onClick={() => onReplace([])}
        >
          <X />
        </Button>
      </div>
      <GroupItems
        {...context}
        group={group}
        onChange={(next) => onReplace([next])}
        extraAction={
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={group.negated}
            title={
              group.negated ? 'Turn off "not" of the group first' : undefined
            }
            onClick={() => onReplace(group.items)}
            data-testid="rule-ungroup"
          >
            Ungroup
          </Button>
        }
      />
    </div>
  );
}

function TermRow({
  term,
  removable,
  tagValues,
  invalidTermId,
  onReplace,
}: ItemProps & { term: TermDraft; removable: boolean }) {
  const invalid = term.id === invalidTermId;

  /** The note next to a text that is not among the suggestions. */
  function noteOf(
    whyNeverStored: (
      text: string,
      tagValues: SessionRulesTagValues,
    ) => string | undefined,
  ) {
    return (text: string) =>
      tagValues &&
      (whyNeverStored(text, tagValues) ? 'never stored' : 'not seen yet');
  }

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="rule-term">
      <NotToggle
        negated={term.negated}
        onChange={(negated) => onReplace([{ ...term, negated }])}
      />
      <TagPicker<string>
        label="Tag key"
        placeholder="Pick or type a key"
        value={term.key}
        options={Object.keys(tagValues?.tags ?? {})
          .sort()
          .map((value) => ({ value }))}
        noteFor={noteOf(whyKeyNeverStored)}
        invalid={invalid && term.key === undefined}
        onPick={(key) =>
          onReplace([
            {
              ...term,
              key,
              // A value belongs to its key.
              value:
                term.key === undefined || term.key === key
                  ? term.value
                  : undefined,
            },
          ])
        }
        testId="rule-key"
      />
      <span className="text-sm text-muted-foreground">=</span>
      <TagPicker<string | null>
        label="Tag value"
        placeholder="Pick or type a value"
        value={term.value}
        options={seenValues(tagValues, term.key)}
        noteFor={noteOf(whyValueNeverStored)}
        anyValue={null}
        invalid={invalid && term.key !== undefined}
        onPick={(value) => onReplace([{ ...term, value }])}
        testId="rule-value"
      />
      {removable && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Remove term"
          onClick={() => onReplace([])}
          data-testid="rule-remove-term"
        >
          <X />
        </Button>
      )}
    </div>
  );
}
