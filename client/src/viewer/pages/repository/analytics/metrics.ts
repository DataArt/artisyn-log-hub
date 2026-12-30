import type { ViewExplain } from './analytics-state';

export type FilesMetricKey = string;

/** How the two layouts of the timeline views read; shared by the metric explanations. */
const LAYOUT_NOTE =
  'Vertical layout: one bar per hour, by the start of the session. Horizontal layout: sessions or groups ranked.';

export interface FilesMetricDef {
  key: FilesMetricKey;
  label: string;
  shortLabel: string;
  description: string;
  format: (v: number) => string;
  yLabel: string;
  explain: ViewExplain;
}

function formatBytes(v: number): string {
  if (v >= 1_048_576) return `${(v / 1_048_576).toFixed(1)} MB`;
  if (v >= 1_024) return `${(v / 1_024).toFixed(1)} KB`;
  return `${v} B`;
}

const STATIC_FILES_METRICS: FilesMetricDef[] = [
  {
    key: 'filesEditedWritten',
    // Relabel — COPY ONLY: the key, format and yLabel are
    // untouched, so no historical figure shifts. The name now says what the number
    // actually counts, which the description already spelled out.
    label: 'Edit/write calls',
    shortLabel: 'Edited',
    description:
      'Edit, Write and MultiEdit tool calls across the whole session tree — the session itself plus every sub-agent it spawned. A count of calls, not of distinct files.',
    format: (v) => v.toLocaleString(),
    yLabel: 'files',
    explain: {
      shows: 'The number of Edit, Write and MultiEdit calls.',
      questions: [
        'When did the agent edit files the most?',
        'Which sessions made the most edits?',
      ],
      howToRead: `${LAYOUT_NOTE} Counts calls, not distinct files: a file edited twice counts twice. Sub-agents are included.`,
    },
  },
  {
    key: 'linesChanged',
    // The key is in saved URLs. The value is `diffLines`.
    label: 'Lines changed',
    shortLabel: 'Lines',
    description:
      'Lines added plus lines removed, by the diffs of the Edit, Write and MultiEdit calls and of the shell commands, over the whole session tree — the session itself plus every sub-agent it spawned.',
    format: (v) => v.toLocaleString(),
    yLabel: 'lines',
    explain: {
      shows:
        'The number of lines the agent added and removed, with the file tools and with shell commands.',
      questions: [
        'When was the most code changed?',
        'Which sessions changed the most lines?',
      ],
      howToRead: `${LAYOUT_NOTE} Added and removed lines count together. Sub-agents are included. Changes without a recorded diff are missing; Productivity Counters says how many there are and shows added and removed lines apart.`,
    },
  },
];

const CATEGORY_METRIC_KEY = /^cat:(.+):(files|bytes)$/;

/** Whether `key` has the form of a per-category metric of `buildFilesMetrics`. */
export function isCategoryMetricKey(key: FilesMetricKey): boolean {
  return CATEGORY_METRIC_KEY.test(key);
}

/** The file category of a per-category metric key; undefined for any other key. */
export function categoryOfMetricKey(key: FilesMetricKey): string | undefined {
  return CATEGORY_METRIC_KEY.exec(key)?.[1];
}

export function buildFilesMetrics(categories: string[]): FilesMetricDef[] {
  const categoryMetrics: FilesMetricDef[] = categories.flatMap((cat) => [
    {
      key: `cat:${cat}:files`,
      label: `${cat} files accessed`,
      shortLabel: `${cat} files`,
      description: `Number of ${cat} files read`,
      format: (v) => v.toLocaleString(),
      yLabel: 'files',
      explain: {
        shows: `The number of Read calls on files of the "${cat}" category.`,
        questions: [
          `When did the agent read the most ${cat} files?`,
          `Which sessions read the most ${cat} files?`,
        ],
        howToRead: `${LAYOUT_NOTE} Counts Read calls: a file read twice counts twice. Only reads of the main session count; reads of sub-agents are in Usage Ranking. Categories come from the file category settings.`,
      },
    },
    {
      key: `cat:${cat}:bytes`,
      label: `${cat} bytes read`,
      shortLabel: `${cat} bytes`,
      description: `Total bytes of ${cat} content read`,
      format: formatBytes,
      yLabel: 'bytes',
      explain: {
        shows: `The amount of text that Read calls returned from files of the "${cat}" category.`,
        questions: [
          `When did ${cat} files fill the context the most?`,
          `Which sessions read the most ${cat} content?`,
        ],
        howToRead: `${LAYOUT_NOTE} The size is the length of the returned text; a file read twice counts twice. Only reads of the main session count; reads of sub-agents are in Usage Ranking. Categories come from the file category settings.`,
      },
    },
  ]);
  return [...categoryMetrics, ...STATIC_FILES_METRICS];
}

export const FILES_METRICS: FilesMetricDef[] = STATIC_FILES_METRICS;

export type VisionMetricKey = 'imageCount' | 'imageTotalBytes';

export interface VisionMetricDef {
  key: VisionMetricKey;
  label: string;
  shortLabel: string;
  description: string;
  format: (v: number) => string;
  yLabel: string;
  explain: ViewExplain;
}

export const VISION_METRICS: VisionMetricDef[] = [
  {
    key: 'imageCount',
    label: 'Images examined',
    shortLabel: 'Images',
    description: 'Number of images passed to the model as vision input',
    format: (v) => v.toLocaleString(),
    yLabel: 'images',
    explain: {
      shows: 'The number of images the model received in tool results.',
      questions: [
        'When were the most images examined?',
        'Which sessions looked at the most images?',
      ],
      howToRead: `${LAYOUT_NOTE} An image read twice counts twice. Only the main session counts, without sub-agents.`,
    },
  },
  {
    key: 'imageTotalBytes',
    label: 'Image bytes',
    shortLabel: 'Bytes',
    description: 'Total decoded bytes of all images passed to the model',
    format: (v) => {
      if (v >= 1_048_576) return `${(v / 1_048_576).toFixed(1)} MB`;
      if (v >= 1_024) return `${(v / 1_024).toFixed(1)} KB`;
      return `${v} B`;
    },
    yLabel: 'bytes',
    explain: {
      shows: 'The total size of the images the model received in tool results.',
      questions: [
        'Which sessions work with the largest images?',
        'When was the most image data sent?',
      ],
      howToRead: `${LAYOUT_NOTE} The size is that of the decoded image files, not tokens. Only the main session counts, without sub-agents.`,
    },
  },
];

export type ProductivityMetricKey =
  | 'linesPerHour'
  | 'costPerHour'
  | 'costPerLine';

export interface ProductivityMetricDef {
  key: ProductivityMetricKey;
  label: string;
  shortLabel: string;
  description: string;
  format: (v: number) => string;
  yLabel: string;
  explain: ViewExplain;
}

export const PRODUCTIVITY_METRICS: ProductivityMetricDef[] = [
  {
    key: 'linesPerHour',
    label: 'Lines per hour',
    shortLabel: 'Lines',
    description: 'Lines of code changed per autonomous work hour',
    format: (v) => Math.round(v).toLocaleString(),
    yLabel: 'lines/hr',
    explain: {
      shows: 'Lines added and removed per hour of autonomous work.',
      questions: [
        'In which sessions did the agent change code the fastest?',
        'Does the output per hour change over time?',
      ],
      howToRead: `${LAYOUT_NOTE} Higher means more lines per hour. Lines are added plus removed lines, sub-agents included. Sessions without work time are left out.`,
    },
  },
  {
    key: 'costPerHour',
    label: 'Cost per hour',
    shortLabel: 'Cost/hr',
    description: 'Model cost spent per autonomous work hour',
    format: (v) => (v < 0.01 ? `$${v.toFixed(4)}/hr` : `$${v.toFixed(2)}/hr`),
    yLabel: '$/hr',
    explain: {
      shows: 'Model cost per hour of autonomous work.',
      questions: [
        'Which sessions burn money the fastest?',
        'What does an hour of agent work cost?',
      ],
      howToRead: `${LAYOUT_NOTE} US dollars per hour; lower is cheaper. The cost includes sub-agents. Sessions without work time or without a known cost are left out.`,
    },
  },
  {
    key: 'costPerLine',
    label: 'Cost per line',
    shortLabel: 'Cost/line',
    description: 'Model cost spent per line of code changed',
    format: (v) =>
      v < 0.0001
        ? `$${v.toFixed(6)}/line`
        : v < 0.01
          ? `$${v.toFixed(4)}/line`
          : `$${v.toFixed(2)}/line`,
    yLabel: '$/line',
    explain: {
      shows: 'Model cost per added or removed line of code.',
      questions: [
        'What does a line of code cost?',
        'Which sessions spent a lot for few lines?',
      ],
      howToRead: `${LAYOUT_NOTE} US dollars per line; lower is cheaper. Cost and lines include sub-agents. Sessions without changed lines or that have no known cost are left out.`,
    },
  },
];

export type LogLinesMetricKey = 'logLineCount';

export interface LogLinesMetricDef {
  key: LogLinesMetricKey;
  label: string;
  shortLabel: string;
  description: string;
  format: (v: number) => string;
  yLabel: string;
}

export const LOG_LINES_METRICS: LogLinesMetricDef[] = [
  {
    key: 'logLineCount',
    label: 'Log lines',
    shortLabel: 'Lines',
    description: 'Number of JSONL records in the Claude session log',
    format: (v) => v.toLocaleString(),
    yLabel: 'lines',
  },
];

/** The one "lines changed" figure: added plus removed lines, by the recorded diffs. */
export function diffLines(lines: {
  linesAdded: number;
  linesRemoved: number;
}): number {
  return lines.linesAdded + lines.linesRemoved;
}

export interface ProductivitySession {
  workTimeMs: number;
  totalCost: number | null;
  linesAdded: number;
  linesRemoved: number;
}

export function computeProductivityValue(
  session: ProductivitySession,
  key: ProductivityMetricKey,
): number | null {
  switch (key) {
    case 'linesPerHour':
      return session.workTimeMs === 0
        ? null
        : Math.round(diffLines(session) / (session.workTimeMs / 3_600_000));
    case 'costPerHour':
      return session.totalCost == null || session.workTimeMs === 0
        ? null
        : session.totalCost / (session.workTimeMs / 3_600_000);
    case 'costPerLine':
      return session.totalCost == null || diffLines(session) === 0
        ? null
        : session.totalCost / diffLines(session);
  }
}
