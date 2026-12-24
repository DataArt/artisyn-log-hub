import { stripBinaryPayloads } from '@loghub/binary-stub';
import { isUtf8 } from 'buffer';
import { createHash } from 'crypto';
import { canonicalJson } from './body-blocks/canonical-json';
import type { TempScope } from './body-blocks/ingest-temp-files.service';
import { type LineLimit, readLines } from './body-blocks/line-reader';
import {
  type FileLineSource,
  type LineFile,
  lineKind,
} from './body-blocks/line-source';
import type { SpoolWriter } from './body-blocks/spool-writer';
import type { IngestProgress } from './ingest-progress';
import { lightTranscriptLine } from './light-line';
import { type DroppedNdjsonLine, NdjsonTolerance } from './ndjson-parser';
import { OKF_EXTERNAL_SNAPSHOT_LINE_TYPE } from './okf/okf-external-snapshot';

// The two passes of the upload queue over a staged body. Both hold one line at a time.

/** Log types whose stats depend on the tree's artisyn edit records (DD-21). */
export function isTranscriptType(
  logType: string,
): logType is 'claude' | 'claude-subagent' {
  return logType === 'claude' || logType === 'claude-subagent';
}

/** Lines of an artisyn log that are stored as they are; the server stores them, not the thread. */
const SNAPSHOT_LINE_TYPES: ReadonlySet<string> = new Set([
  'harness-snapshot',
  'harness-snapshot-ref',
  'okf-snapshot',
  'okf-snapshot-ref',
  OKF_EXTERNAL_SNAPSHOT_LINE_TYPE,
]);

export interface StagedBodyDigest {
  /** sha256 hex of the body as text: invalid UTF-8 counts as the characters it is decoded to. */
  sha256: string;
  /** The body has only white space. */
  blank: boolean;
}

/**
 * Pass 1: hashes a staged body. Fails with `LineTooLongError` at a line over the limit, before it
 * holds that line.
 */
export async function digestStagedBody(
  stream: AsyncIterable<unknown>,
  limit: LineLimit,
  progress: IngestProgress,
): Promise<StagedBodyDigest> {
  const hash = createHash('sha256');
  let blank = true;
  for await (const { lineNo, bytes } of readLines(stream, limit)) {
    if (lineNo > 1) hash.update('\n');
    // A line break never is a part of another character, so lines can be decoded one by one.
    hash.update(isUtf8(bytes) ? bytes : Buffer.from(bytes.toString('utf8')));
    if (blank) blank = bytes.toString('utf8').trim() === '';
    progress.advance();
  }
  return { sha256: hash.digest('hex'), blank };
}

/** A parsed upload in temporary files, with binary payloads replaced by stubs. */
export interface SpooledUpload {
  /**
   * Lines in canonical JSON, as `LogBodyWriter` stores them. `null` for `claude-otel`: its log
   * holds a summary of all chunks, not the uploaded lines.
   */
  canonical: LineFile | null;
  /** Lines for the extraction thread. `null` for a log type without derived values. */
  extraction: LineFile | null;
  /** The {@link SNAPSHOT_LINE_TYPES} lines of an `artisyn` log, else `null`. */
  snapshots: LineFile | null;
  /** Malformed lines that were left out. */
  dropped: DroppedNdjsonLine[];
  /** Lines of the staged file, blank ones included. */
  totalLines: number;
}

function newSpoolIf(
  wanted: boolean,
  scope: TempScope,
): Promise<SpoolWriter | null> {
  return wanted ? scope.newSpool() : Promise.resolve(null);
}

/**
 * Pass 2: parses a staged body into temporary files, tolerating a few malformed lines. A zip
 * import reads its transcripts with it too, with a strict `tolerance`.
 */
export async function spoolUpload(
  stream: AsyncIterable<unknown>,
  limit: LineLimit,
  logType: string,
  scope: TempScope,
  progress: IngestProgress,
  tolerance: NdjsonTolerance = new NdjsonTolerance(),
): Promise<SpooledUpload> {
  const isTranscript = isTranscriptType(logType);
  const isArtisyn = logType === 'artisyn';
  const isOtel = logType === 'claude-otel';
  const canonical = await newSpoolIf(!isOtel, scope);
  const extraction = await newSpoolIf(
    isTranscript || isArtisyn || isOtel,
    scope,
  );
  const snapshots = await newSpoolIf(isArtisyn, scope);

  let totalLines = 0;
  for await (const { lineNo, bytes } of readLines(stream, limit)) {
    totalLines = lineNo;
    progress.advance();
    const parsed = tolerance.parse(lineNo, bytes.toString('utf8'));
    if (parsed === undefined) continue;
    const line = stripBinaryPayloads(parsed).record;
    const kind = lineKind(line);
    await canonical?.push(canonicalJson(line), kind);
    if (extraction !== null) {
      const json = JSON.stringify(
        isTranscript ? lightTranscriptLine(line) : line,
      );
      await extraction.push(json, kind);
      if (SNAPSHOT_LINE_TYPES.has(kind)) await snapshots?.push(json, kind);
    }
  }
  tolerance.finish(totalLines);
  return {
    canonical: (await canonical?.finish()) ?? null,
    extraction: (await extraction?.finish()) ?? null,
    snapshots: (await snapshots?.finish()) ?? null,
    dropped: tolerance.dropped,
    totalLines,
  };
}

/** Adds all lines of a finished file to another one. */
export async function copyLines(
  from: FileLineSource,
  to: SpoolWriter,
  progress: IngestProgress,
): Promise<void> {
  let index = 0;
  for (const json of from.texts()) {
    await to.push(json, from.file.kinds[index]);
    index += 1;
    progress.advance();
  }
}
