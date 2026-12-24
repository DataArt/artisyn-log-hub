import {
  ApiError,
  type SessionLogBlock,
  type SessionLogBlockBody,
  type SessionLogLine,
  type SessionLogPart,
} from '../../../api';

/** A loaded log. `blocks` tells which lines came from which block, when it was read in blocks. */
export interface LoadedLogPart {
  lines: SessionLogLine[];
  blocks?: { rev: string; lines: number }[];
}

/** Loaded blocks by `rev`: a block of the same revision has the same lines in every version. */
export type KnownBlocks = Map<string, SessionLogLine[]>;

export interface LoadPartOptions {
  fetchWhole(part: SessionLogPart): Promise<SessionLogLine[]>;
  fetchBlock(
    part: SessionLogPart,
    blockNo: number,
  ): Promise<SessionLogBlockBody>;
  /** Reads the manifest again; the current entry of this part, or undefined when it is gone. */
  reloadPart(part: SessionLogPart): Promise<SessionLogPart | undefined>;
  /** Blocks already in hand; the loaded ones are added, so a repeated load continues. */
  known?: KnownBlocks;
  /** How many blocks load at the same time. */
  concurrency?: number;
  signal?: AbortSignal;
  /** The version whose blocks are loaded from now on; called again when the log has changed. */
  onVersion?(part: SessionLogPart): void;
  /** One more block of the current version is in `known`. */
  onBlock?(): void;
}

/** A log of one block, or one the server cannot split yet, loads with one request. */
export function isLoadedInBlocks(part: SessionLogPart): boolean {
  return part.blocks !== undefined && part.blocks.length > 1;
}

/** The blocks of an already loaded version, for reuse by the next one. */
export function blocksOfLoadedPart(loaded: LoadedLogPart): KnownBlocks {
  const known: KnownBlocks = new Map();
  let first = 0;
  for (const block of loaded.blocks ?? []) {
    known.set(block.rev, loaded.lines.slice(first, first + block.lines));
    first += block.lines;
  }
  return known;
}

function sameBlocks(
  a: readonly SessionLogBlock[],
  b: readonly SessionLogBlock[],
): boolean {
  return a.length === b.length && a.every((block, i) => block.rev === b[i].rev);
}

/**
 * Loads the missing blocks of one version into `known`. Returns the reason when the server no
 * longer has this version, or null when every block is there; any other failure is thrown.
 */
async function loadMissingBlocks(
  part: SessionLogPart,
  blocks: readonly SessionLogBlock[],
  known: KnownBlocks,
  { fetchBlock, concurrency = 1, signal, onBlock }: LoadPartOptions,
): Promise<Error | null> {
  let next = 0;
  let stopped = false;
  let changed: Error | null = null;
  const worker = async (): Promise<void> => {
    while (!stopped && next < blocks.length) {
      const blockNo = next++;
      const { rev } = blocks[blockNo];
      if (known.has(rev)) continue;
      try {
        const body = await fetchBlock(part, blockNo);
        signal?.throwIfAborted();
        // Also a block of a newer version is worth keeping: the next manifest lists it.
        if (body.rev !== null) known.set(body.rev, body.lines);
        if (body.rev === rev) {
          onBlock?.();
        } else {
          stopped = true;
          changed = new Error('The log changed while it was loading');
        }
      } catch (err) {
        stopped = true;
        if (!(err instanceof ApiError) || err.statusCode !== 404) throw err;
        changed = err;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(concurrency, blocks.length) }, worker),
  );
  return changed;
}

/**
 * Loads one log: block by block when it has several, else whole. Every block is checked against
 * the revision in the manifest; when they differ, the manifest is read again and only the blocks
 * that changed are loaded, so the result is always one version of the log.
 */
export async function loadSessionLogPart(
  part: SessionLogPart,
  options: LoadPartOptions,
): Promise<LoadedLogPart> {
  const { fetchWhole, reloadPart, signal, onVersion } = options;
  const known: KnownBlocks = options.known ?? new Map();
  let current = part;
  for (;;) {
    signal?.throwIfAborted();
    const blocks = current.blocks;
    if (blocks === undefined || !isLoadedInBlocks(current)) {
      return { lines: await fetchWhole(current) };
    }
    onVersion?.(current);
    const changed = await loadMissingBlocks(current, blocks, known, options);
    if (changed === null) {
      const bodies = blocks.map((block) => known.get(block.rev) ?? []);
      return {
        lines: bodies.flat(),
        blocks: blocks.map((block, i) => ({
          rev: block.rev,
          lines: bodies[i].length,
        })),
      };
    }
    const reloaded = await reloadPart(current);
    // The manifest still names the blocks that the server does not give: asking again is no help.
    if (reloaded === undefined || sameBlocks(blocks, reloaded.blocks ?? [])) {
      throw changed;
    }
    current = reloaded;
  }
}
