import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { pipeline, Readable } from 'stream';
import * as zlib from 'zlib';
import { acceptsGzip } from '../common/accept-encoding';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import { textList } from './analytics/scoped-sessions.sql';
import { readOtelStateRow } from './otel/otel-facts-read.sql';
import { computeOtelLiveness } from './otel/otel-facts.reader';
import type {
  SessionLogPart,
  SessionLogPartsManifest,
} from './dto/session-log-parts.dto';
import { joinedGzipBytes, joinGzip } from './body-blocks/join-gzip';
import type { DrizzleTx } from './body-blocks/log-body-reader';
import { LogBodyText } from './body-blocks/log-body-text';
import { stripArtisynBodyText } from './harness-viewer-projection';
import { partCacheCounters } from './part-cache/part-cache-counters';
import type { PartCacheFill } from './part-cache/part-cache-fill';
import { PartCacheService } from './part-cache/part-cache.service';
import type { TreeLogRowMeta } from './session-tree-logs-meta';
import { writeChunk } from './streaming/response-stream';

/**
 * Age after which a still-pending upload or re-extract request marks the manifest's derived
 * figures as lagging (DD-14).
 */
export const DERIVED_LAG_MS = 30_000;

/** DD-8: a part's revision — `body_rev` when set, else `'u' + updated_at` in microseconds. */
export function partRev(meta: TreeLogRowMeta): string {
  return meta.bodyRev ?? `u${meta.updatedAtMicros}`;
}

/**
 * FR-23: the ETag suffix of an artisyn part served stripped to a viewer who is not the session
 * owner — a different representation of the same revision, so it never matches the owner's tag.
 */
const STRIPPED_ETAG_SUFFIX = '-s';

/** DD-12: the part's strong ETag (`stripped`: the FR-23 non-owner representation). */
export function partETag(meta: TreeLogRowMeta, stripped = false): string {
  return `"${partRev(meta)}${stripped ? STRIPPED_ETAG_SUFFIX : ''}"`;
}

/** True when `If-None-Match` names the current ETag of the resource (or is `*`). */
export function etagMatches(req: Request, etag: string): boolean {
  const header = req.headers['if-none-match'];
  if (header === undefined) return false;
  const values = (Array.isArray(header) ? header.join(',') : header)
    .split(',')
    .map((v) => v.trim().replace(/^W\//, ''));
  return values.some((v) => v === etag || v === '*');
}

/** The headers every part answer carries (200 and 304), mirroring `precompressed-static.ts`. */
export function setPartHeaders(res: Response, etag: string): void {
  // Set even when identity is served, so a shared cache never cross-serves encodings.
  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('ETag', etag);
  // `no-store` like every /api answer (FR-15, common/security-headers.ts): a part is a user's
  // private data and must never sit in a shared or disk cache. The ETag still lets a caller that
  // sends If-None-Match get a cheap 304.
  res.setHeader('Cache-Control', 'no-store');
}

/** Headers and status of a 200. */
function startAnswer(res: Response, etag: string): void {
  setPartHeaders(res, etag);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.status(200);
}

/** `rev` of a block in the manifest; in quotes its ETag. */
function blockRev(checksum: string, stripped: boolean): string {
  return stripped ? `${checksum}${STRIPPED_ETAG_SUFFIX}` : checksum;
}

/** Largest value of the `block_no` column. */
const MAX_BLOCK_NO = 2_147_483_647;

function blockNotFound(): NotFoundException {
  return new NotFoundException('Session log block not found');
}

/** Only numeric `body_rev` revisions are cached (DD-2); legacy `u…` revisions never are. */
const CACHEABLE_REV_RE = /^\d+$/;

function toBuffer(chunk: string | Buffer): Buffer {
  return Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
}

/** Yields an already-read first chunk, then the rest of the iterator, dropping nothing. */
async function* firstThenRest(
  first: Buffer,
  rest: AsyncIterator<string | Buffer>,
): AsyncGenerator<Buffer> {
  yield first;
  for (;;) {
    const next = await rest.next();
    if (next.done === true) return;
    yield toBuffer(next.value);
  }
}

/**
 * The session-log parts API (impl-plan DD-11, DD-12, DD-14 of 2026-11-23-session-logs-streaming):
 * the manifest of a session tree's stored logs, one log's body, and one block of it. A body is read
 * and sent block by block; a gzip answer is joined from the compressed parts of the blocks.
 */
@Injectable()
export class SessionLogPartsService {
  private readonly logger = new Logger(SessionLogPartsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly cache: PartCacheService,
    private readonly bodies: LogBodyText,
  ) {}

  /**
   * DD-11: the manifest — every `meta` row with a body, in DD-5 order, with its DD-8 revision,
   * plus the tree's small figures (`extras`) and the DD-14 lag flag. A body stored in blocks also
   * lists them; their revisions are those of the bytes this viewer gets.
   */
  async buildManifest(
    rootRowId: number,
    meta: readonly TreeLogRowMeta[],
    extras: Omit<
      SessionLogPartsManifest,
      'parts' | 'derivedLagging' | 'liveness' | 'serverTime'
    >,
    viewerIsOwner: boolean,
  ): Promise<SessionLogPartsManifest> {
    const stored = meta.filter((m) => !m.bodyIsNull);
    const lists = await this.bodies.blockLists(stored.map((m) => m.logId));
    const parts = stored.map((m): SessionLogPart => {
      const list = lists.get(m.logId);
      const stripped = m.logType === 'artisyn' && !viewerIsOwner;
      return {
        sessionId: m.sessionId,
        logType: m.logType,
        // An upload since the metadata read: the revision of the listed blocks.
        rev: list?.bodyRev ?? partRev(m),
        parentSessionId: m.parentSessionId,
        agentDescription: m.agentDescription,
        workflowPhase: m.workflowPhase,
        workflowRunId: m.workflowRunId,
        ...(list && {
          blocks: list.blocks.map((block) => ({
            rev: blockRev(block.checksum, stripped),
            lines: block.lineCount,
            bytes: block.bytes,
          })),
        }),
      };
    });
    const sessionIds = [...new Set(meta.map((m) => m.sessionId))];
    const now = new Date();
    const [derivedLagging, otelState] = await Promise.all([
      this.isDerivedLagging(rootRowId, sessionIds),
      readOtelStateRow(this.db, rootRowId),
    ]);
    return {
      parts,
      subagentStats: extras.subagentStats,
      rootStats: extras.rootStats,
      workflows: extras.workflows,
      turnEndAdvisor: extras.turnEndAdvisor,
      sessionAttribution: extras.sessionAttribution,
      harnessSnapshot: extras.harnessSnapshot,
      tags: extras.tags,
      tagNoise: extras.tagNoise,
      derivedLagging,
      liveness: computeOtelLiveness(otelState, now),
      serverTime: now.toISOString(),
    };
  }

  /**
   * DD-14: true when an upload of one of the tree's sessions has waited in the queue, or the
   * root has waited for a re-extract, longer than {@link DERIVED_LAG_MS}.
   */
  private async isDerivedLagging(
    rootRowId: number,
    sessionIds: readonly string[],
  ): Promise<boolean> {
    const lagInterval = `${DERIVED_LAG_MS} milliseconds`;
    const uploadLag =
      sessionIds.length === 0
        ? sql`false`
        : sql`EXISTS (
            SELECT 1 FROM upload_queue uq
            WHERE uq.session_id IN (${textList([...sessionIds])})
              AND uq.status IN ('pending', 'processing')
              AND uq.received_at < now() - ${lagInterval}::interval
          )`;
    const result = await this.db.execute(sql`
      SELECT (${uploadLag}
        OR EXISTS (
          SELECT 1 FROM session_reextract_queue rq
          WHERE rq.session_pk = ${rootRowId}
            AND rq.requested_at < now() - ${lagInterval}::interval
        )) AS lagging
    `);
    const row = (result.rows as unknown as { lagging: boolean }[])[0];
    return row?.lagging === true;
  }

  /**
   * DD-12: writes one part's body (a JSON array of log lines) with a 200. The caller has
   * already answered 404 / 400 / 304 and holds a `LogStreamLimiter` permit.
   *
   * The body is read block by block in one snapshot. Gzip accepted → one gzip stream joined from
   * the compressed parts of the blocks, with `Content-Length` when all of them are stored; a part
   * that is missing is compressed on the way. Gzip not accepted → the text of the blocks. A row
   * that vanished since the metadata read answers 404 (nothing has been written yet then).
   *
   * Disk cache (impl-plan DD-5 of 2026-11-24-session-parts-disk-cache), for numeric revisions:
   *
   * - hit — when `<cache>/<logId>/<rev>.json.gz` exists, a revision-only query confirms that it is
   *   still current, and the file is streamed with the same headers (gzip as is, or gunzipped). A
   *   stale revision, or a file whose first read fails, falls through to the database path; a
   *   vanished row answers 404 before anything is written;
   * - miss — a gzip answer is written to the cache while it is sent. The file appears only after
   *   the whole answer has been sent.
   *
   * `stripped` (FR-23): an artisyn part for a viewer who is not the session owner. The personal
   * harness bodies are stripped block by block; the stored parts and the disk cache hold the
   * owner's bytes and are not used.
   */
  async streamPart(
    req: Request,
    res: Response,
    meta: TreeLogRowMeta,
    stripped = false,
  ): Promise<void> {
    if (!stripped && this.cache.enabled && meta.bodyRev !== null) {
      if (await this.streamFromCache(req, res, meta.logId, meta.bodyRev)) {
        partCacheCounters.hit();
        return;
      }
      partCacheCounters.miss();
    }

    const project = stripped ? stripArtisynBodyText : undefined;
    const cacheFile: { fill: PartCacheFill | null } = { fill: null };
    const write = async (tx: DrizzleTx): Promise<void> => {
      const head = await this.bodies.head(tx, meta.logId);
      if (head === null) {
        throw new NotFoundException('Session log part not found');
      }
      // The ETag names the revision of the bytes actually sent: the row may have been rewritten
      // since the metadata read, and a stale ETag would let a later 304 pin the old body.
      const etag = `"${head.rev}${stripped ? STRIPPED_ETAG_SUFFIX : ''}"`;
      if (!head.isArray) {
        const text = await this.bodies.valueText(tx, head.logId);
        startAnswer(res, etag);
        await writeChunk(res, project ? project(text) : text);
        return;
      }
      if (acceptsGzip(req)) {
        const size = stripped
          ? null
          : await this.bodies.readyGzipBytes(tx, head.logId);
        if (!stripped && CACHEABLE_REV_RE.test(head.rev)) {
          cacheFile.fill = await this.cache.startFill(
            head.logId,
            head.rev,
            size,
          );
        }
        startAnswer(res, etag);
        res.setHeader('Content-Encoding', 'gzip');
        if (size !== null) res.setHeader('Content-Length', String(size));
        for await (const chunk of joinGzip(
          this.bodies.gzipParts(tx, head, project),
        )) {
          await cacheFile.fill?.write(chunk);
          await writeChunk(res, chunk);
        }
        return;
      }
      startAnswer(res, etag);
      await writeChunk(res, '[');
      for await (const piece of this.bodies.innerText(
        tx,
        head.logId,
        project,
      )) {
        await writeChunk(res, piece);
      }
      await writeChunk(res, ']');
    };
    try {
      await this.bodies.snapshot(write);
    } catch (err) {
      await cacheFile.fill?.abort();
      throw err;
    }
    res.end();
    cacheFile.fill?.commit();
  }

  /** The ETag of one block; 404 when there is none or the body has not moved to blocks yet. */
  async blockETag(
    logId: number,
    blockNo: number,
    stripped: boolean,
  ): Promise<string> {
    const checksum =
      blockNo > MAX_BLOCK_NO
        ? null
        : await this.bodies.blockChecksum(logId, blockNo);
    if (checksum === null) throw blockNotFound();
    return `"${blockRev(checksum, stripped)}"`;
  }

  /**
   * Writes one block of a body as a JSON array of its lines. The caller has already checked that
   * it exists ({@link blockETag}); the ETag sent is that of the bytes read here.
   */
  async sendBlock(
    req: Request,
    res: Response,
    logId: number,
    blockNo: number,
    stripped: boolean,
  ): Promise<void> {
    const project = stripped ? stripArtisynBodyText : undefined;
    if (!acceptsGzip(req)) {
      const block = await this.bodies.blockText(logId, blockNo, project);
      if (block === null) throw blockNotFound();
      startAnswer(res, `"${blockRev(block.checksum, stripped)}"`);
      await writeChunk(res, block.text);
      res.end();
      return;
    }
    const block = await this.bodies.blockGzip(logId, blockNo, project);
    if (block === null) throw blockNotFound();
    startAnswer(res, `"${blockRev(block.checksum, stripped)}"`);
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader(
      'Content-Length',
      String(joinedGzipBytes(1, block.part.gz.length)),
    );
    for await (const chunk of joinGzip([block.part])) {
      await writeChunk(res, chunk);
    }
    res.end();
  }

  /**
   * DD-5 steps 1–3: answers from the cache file when it exists and is still current. Returns
   * false (with nothing written) when the caller must fall through to the database path;
   * throws 404 (with nothing written) when the row is gone.
   */
  private async streamFromCache(
    req: Request,
    res: Response,
    logId: number,
    bodyRev: string,
  ): Promise<boolean> {
    const hit = await this.cache.openForRead(logId, bodyRev);
    if (hit === null) return false;
    try {
      const result = await this.db.execute(sql`
        SELECT body_rev::text AS rev FROM logs WHERE id = ${logId}
      `);
      const revRow = (result.rows as { rev: string | null }[])[0];
      if (revRow === undefined) {
        throw new NotFoundException('Session log part not found');
      }
      if (revRow.rev !== bodyRev) return false;

      // Probe the file before any header goes out, so a read failure can still fall back (FR-10).
      const rest = hit.stream[Symbol.asyncIterator]();
      let first: Buffer;
      try {
        const next = await rest.next();
        if (next.done === true) {
          throw new Error('cache file is empty');
        }
        first = toBuffer(next.value);
      } catch (err) {
        this.logger.warn(
          `Part cache read failed for log ${logId}, serving from the database: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        return false;
      }

      startAnswer(res, `"${bodyRev}"`);
      if (acceptsGzip(req)) {
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Length', String(hit.size));
        for await (const chunk of firstThenRest(first, rest)) {
          await writeChunk(res, chunk);
        }
      } else {
        await this.writeGunzipped(res, firstThenRest(first, rest));
      }
      res.end();
    } finally {
      hit.stream.destroy();
    }
    this.cache.touchOnHit(hit);
    return true;
  }

  /** Gunzips a gzip byte sequence into the response; a source error rejects the write. */
  private async writeGunzipped(
    res: Response,
    source: AsyncIterable<Buffer>,
  ): Promise<void> {
    const src = Readable.from(source);
    const gunzip = zlib.createGunzip();
    // pipeline destroys the gunzip with the source's error, so the loop below rejects.
    pipeline(src, gunzip, () => undefined);
    try {
      for await (const chunk of gunzip) {
        if (Buffer.isBuffer(chunk)) await writeChunk(res, chunk);
      }
    } finally {
      gunzip.destroy();
      src.destroy();
    }
  }
}
