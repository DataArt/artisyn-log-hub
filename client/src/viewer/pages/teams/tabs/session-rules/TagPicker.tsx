/** Picks a tag key or value from the ones seen in the repository, or takes a typed one. */
import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../../../lib/cn';
import { Button } from '../../../../ui/button';
import { Input } from '../../../../ui/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '../../../../ui/popover';

/** Most options drawn at once; typing narrows the rest, and the list says how many there are. */
const MAX_SHOWN_OPTIONS = 200;

export interface TagOption {
  value: string;
  sessionCount?: number;
}

interface TagPickerProps<T extends string | null> {
  /** What is picked, e.g. "Tag key". */
  label: string;
  placeholder: string;
  /** `null` is any value. */
  value: string | null | undefined;
  options: readonly TagOption[];
  /** The note next to a typed text that is not among the options, if it is known to be new. */
  noteFor: (typed: string) => string | undefined;
  /** What the "any value" option gives; without it there is no such option. */
  anyValue?: T;
  invalid: boolean;
  onPick: (value: string | T) => void;
  testId: string;
}

interface Choice<T> {
  id: string;
  pick: string | T;
  text: string;
  note: string | undefined;
}

/** `*` is any value, so a literal one is quoted, like in the expression. */
function displayText(value: string | null): string {
  if (value === null) return '*';
  return value === '' || value === '*' ? `"${value}"` : value;
}

export function TagPicker<T extends string | null>(props: TagPickerProps<T>) {
  const { label, placeholder, value, invalid, onPick, testId } = props;
  const [open, setOpen] = useState(false);
  return (
    // `modal`: otherwise the scroll lock of the dialog blocks the wheel over the list.
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-44 justify-between font-normal"
          aria-label={
            value === undefined ? label : `${label}: ${displayText(value)}`
          }
          aria-invalid={invalid}
          title={value ?? undefined}
          data-testid={testId}
        >
          <span
            className={cn(
              'truncate',
              value === undefined && 'text-muted-foreground',
            )}
          >
            {value === undefined ? placeholder : displayText(value)}
          </span>
          <ChevronDown className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-2">
        <TagOptions
          {...props}
          onPick={(picked) => {
            onPick(picked);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function TagOptions<T extends string | null>({
  label,
  options,
  noteFor,
  anyValue,
  onPick,
}: TagPickerProps<T>) {
  const listId = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  // Tags are stored without spaces around them.
  const typed = query.trim();
  const needle = typed.toLowerCase();
  const matching = options
    .filter((option) => option.value.toLowerCase().includes(needle))
    // The exact text first, so Enter takes what was typed.
    .sort((a, b) => Number(b.value === typed) - Number(a.value === typed));
  const choices: Choice<T>[] = matching
    .slice(0, MAX_SHOWN_OPTIONS)
    .map((option) => ({
      id: `seen:${option.value}`,
      pick: option.value,
      text: displayText(option.value),
      note:
        option.sessionCount === undefined
          ? undefined
          : `${option.sessionCount} session${option.sessionCount === 1 ? '' : 's'}`,
    }));
  if (typed !== '' && !options.some((option) => option.value === typed)) {
    choices.unshift({
      id: 'typed',
      pick: typed,
      text: `Use "${typed}"`,
      note: noteFor(typed),
    });
  }
  if (anyValue !== undefined && (typed === '' || typed === '*')) {
    choices.unshift({
      id: 'any',
      pick: anyValue,
      text: '*',
      note: 'any value',
    });
  }
  const activeIndex = Math.min(active, choices.length - 1);
  const optionId = (index: number) => `${listId}-${index}`;

  function moveTo(index: number) {
    if (index < 0 || index >= choices.length) return;
    setActive(index);
    document
      .getElementById(optionId(index))
      ?.scrollIntoView({ block: 'nearest' });
  }

  return (
    <div className="flex flex-col gap-2">
      <Input
        autoFocus
        role="combobox"
        aria-expanded
        aria-controls={listId}
        aria-activedescendant={
          choices.length > 0 ? optionId(activeIndex) : undefined
        }
        aria-label={label}
        className="h-8"
        placeholder="Search or type your own"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            moveTo(activeIndex + (e.key === 'ArrowDown' ? 1 : -1));
          } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (choices.length > 0) onPick(choices[activeIndex].pick);
          }
        }}
        data-testid="tag-picker-input"
      />
      {choices.length === 0 && (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          Nothing to suggest, type your own
        </p>
      )}
      <ul
        id={listId}
        role="listbox"
        aria-label={label}
        className="max-h-60 overflow-y-auto"
      >
        {choices.map((choice, index) => (
          <li
            key={choice.id}
            id={optionId(index)}
            role="option"
            aria-selected={index === activeIndex}
            className={cn(
              'flex cursor-pointer items-baseline justify-between gap-3 rounded-sm px-2 py-1 text-sm hover:bg-accent',
              index === activeIndex && 'bg-accent',
            )}
            onClick={() => onPick(choice.pick)}
            data-testid="tag-picker-option"
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {choice.text}
            </span>
            {choice.note && (
              <span className="shrink-0 text-xs text-muted-foreground">
                {choice.note}
              </span>
            )}
          </li>
        ))}
      </ul>
      {matching.length > MAX_SHOWN_OPTIONS && (
        <p className="px-2 text-xs text-muted-foreground">
          {matching.length - MAX_SHOWN_OPTIONS} more, type to narrow the list
        </p>
      )}
    </div>
  );
}
