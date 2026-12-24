import type {
  SessionLogBlock,
  SessionLogLine,
  SessionLogPart,
} from '../../../api';
import {
  isRootSessionLogPart,
  sessionLogPartKey,
} from './assemble-session-logs';
import type { KnownBlocks } from './load-session-log-part';

/** How much of the root's logs that load in blocks is in hand. */
export interface LogLoadProgress {
  loadedBlocks: number;
  totalBlocks: number;
  loadedBytes: number;
  totalBytes: number;
}

interface PartLoad {
  isRoot: boolean;
  known: KnownBlocks;
  blocks: readonly SessionLogBlock[];
  /** The first blocks of the log, as shown while the rest loads. */
  shown: { revs: string[]; bytes: number; lines: SessionLogLine[] } | null;
}

/**
 * The logs of one session that are loading in blocks. It keeps the loaded blocks until the whole
 * log is in, so a retry or a new version of the log loads only what is missing, and it lets the
 * Logs tab follow the progress without re-rendering the rest of the page.
 */
export class LogLoadStore {
  private readonly parts = new Map<string, PartLoad>();
  private readonly listeners = new Set<() => void>();
  private progress: LogLoadProgress | null = null;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Null when no log of the root session is loading in blocks. */
  readonly getProgress = (): LogLoadProgress | null => this.progress;

  /**
   * The first lines of a log that is still loading, always of one version. They grow only when the
   * loaded part has doubled, so parsing them again and again costs no more than one full parse.
   */
  shownLines(partKey: string): SessionLogLine[] | undefined {
    return this.parts.get(partKey)?.shown?.lines;
  }

  /** The blocks to continue from: those of an unfinished load, else the ones `seed` gives. */
  knownBlocks(part: SessionLogPart, seed: () => KnownBlocks): KnownBlocks {
    const key = sessionLogPartKey(part);
    let load = this.parts.get(key);
    if (load === undefined) {
      load = {
        isRoot: isRootSessionLogPart(part),
        known: seed(),
        blocks: [],
        shown: null,
      };
      this.parts.set(key, load);
    }
    return load.known;
  }

  /** `part` is the version that loads from now on; blocks of other versions are dropped. */
  startVersion(part: SessionLogPart): void {
    const load = this.parts.get(sessionLogPartKey(part));
    if (load === undefined) return;
    load.blocks = part.blocks ?? [];
    const revs = new Set(load.blocks.map((block) => block.rev));
    for (const rev of load.known.keys()) {
      if (!revs.has(rev)) load.known.delete(rev);
    }
    if (load.shown?.revs.some((rev, i) => rev !== load.blocks[i]?.rev)) {
      load.shown = null;
    }
    this.update(load);
  }

  /** A block of `part` was added to its known blocks. */
  blockLoaded(part: SessionLogPart): void {
    const load = this.parts.get(sessionLogPartKey(part));
    if (load !== undefined) this.update(load);
  }

  /** The whole log is in the query cache: its blocks are not needed here any more. */
  finish(partKey: string): void {
    if (this.parts.delete(partKey)) this.publish();
  }

  private update(load: PartLoad): void {
    let count = 0;
    let bytes = 0;
    for (const block of load.blocks) {
      if (!load.known.has(block.rev)) break;
      count++;
      bytes += block.bytes;
    }
    if (count > 0 && bytes >= 2 * (load.shown?.bytes ?? 0)) {
      const revs = load.blocks.slice(0, count).map((block) => block.rev);
      load.shown = {
        revs,
        bytes,
        lines: revs.flatMap((rev) => load.known.get(rev) ?? []),
      };
    }
    this.publish();
  }

  private publish(): void {
    const progress: LogLoadProgress = {
      loadedBlocks: 0,
      totalBlocks: 0,
      loadedBytes: 0,
      totalBytes: 0,
    };
    for (const load of this.parts.values()) {
      if (!load.isRoot) continue;
      for (const block of load.blocks) {
        progress.totalBlocks++;
        progress.totalBytes += block.bytes;
        if (!load.known.has(block.rev)) continue;
        progress.loadedBlocks++;
        progress.loadedBytes += block.bytes;
      }
    }
    this.progress = progress.totalBlocks > 0 ? progress : null;
    for (const listener of this.listeners) listener();
  }
}
