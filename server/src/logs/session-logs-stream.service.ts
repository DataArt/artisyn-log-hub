import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Response } from 'express';
import { LogBodyText } from './body-blocks/log-body-text';
import { stripArtisynBodyText } from './harness-viewer-projection';
import type { PatRequest } from '../pat/pat.middleware';
import type { TreeLogRowMeta } from './session-tree-logs-meta';
import { LogStreamLimiter } from './streaming/log-stream-limiter';
import {
  abortStream,
  ClientStalledError,
  StreamAbortedError,
  writeChunk,
} from './streaming/response-stream';

/**
 * Streams session-log responses one block at a time (impl-plan DD-2, DD-4 of
 * 2026-11-23-session-logs-streaming), so a worker holds at most one block's text plus the
 * socket's buffer instead of the whole tree's bodies and the assembled JSON document.
 */
@Injectable()
export class SessionLogsStreamService {
  private readonly logger = new Logger(SessionLogsStreamService.name);

  constructor(
    private readonly bodies: LogBodyText,
    private readonly limiter: LogStreamLimiter,
  ) {}

  /**
   * Runs `write` under a `LogStreamLimiter` permit (DD-3). Call it after the access checks and
   * the metadata reads — every 4xx must already be thrown — and before the first byte.
   *
   * - The client closing while queued drops the request silently (nothing was sent).
   * - A failure before the first byte is rethrown, so Nest's exception filter answers it.
   * - A failure after the first byte destroys the socket (`abortStream`): the status line is
   *   already out, so a broken connection is the only honest signal left.
   */
  async runLimited(res: Response, write: () => Promise<void>): Promise<void> {
    const controller = new AbortController();
    const onClose = (): void => {
      if (!res.writableFinished) controller.abort();
    };
    res.on('close', onClose);
    let release: (() => void) | undefined;
    try {
      const { pat } = res.req as PatRequest;
      release = await this.limiter.acquire(controller.signal, {
        pat: pat !== undefined,
      });
      await write();
    } catch (err) {
      if (err instanceof StreamAbortedError) {
        if (err instanceof ClientStalledError) this.logger.warn(err.message);
        abortStream(res);
        return;
      }
      if (res.headersSent) {
        this.logger.error(
          `Session log stream failed after the first byte: ${err instanceof Error ? err.message : String(err)}`,
        );
        abortStream(res);
        return;
      }
      throw err;
    } finally {
      release?.();
      res.off('close', onClose);
    }
  }

  /**
   * DD-4: writes the legacy `/logs` document:
   *
   * `{"main":<artisyn + claude merged>,"subagents":[<entry>,…],<tailJson>}`
   *
   * `rows` is `readTreeLogsMeta` output (root claude/artisyn rows, then `claude-subagent` rows in
   * `sessions.session_id` order). `tailJson` is the members after `subagents` without the leading
   * comma and the closing brace: `"subagentStats":…,"rootStats":…,…,"harnessSnapshot":…`.
   * The caller has already answered 404 / 422 for a missing root claude row or NULL body; a
   * root claude body that is gone since then is a 404 too. All bodies are read in one snapshot, so
   * they are of one moment and of one version each.
   *
   * `stripPersonal` (FR-23, a viewer who is not the session owner): the artisyn body goes
   * through `stripArtisynBodyText`, so the owner's personal harness bodies never leave.
   */
  async writeLegacyLogs(
    res: Response,
    rows: readonly TreeLogRowMeta[],
    tailJson: string,
    stripPersonal = false,
  ): Promise<void> {
    const rootClaude = rows.find((r) => r.isRoot && r.logType === 'claude');
    if (rootClaude === undefined) {
      throw new Error('Root claude log row missing');
    }
    const rootArtisyn = rows.find(
      (r) => r.isRoot && r.logType === 'artisyn' && !r.bodyIsNull,
    );

    await this.bodies.snapshot(async (tx) => {
      const claude = await this.bodies.head(tx, rootClaude.logId);
      if (claude === null) {
        throw new NotFoundException('Session logs not found');
      }
      const artisyn =
        rootArtisyn === undefined
          ? null
          : await this.bodies.head(tx, rootArtisyn.logId);

      // Artisyn events (metadata) first, then claude events, as one array.
      await writeChunk(res, '{"main":');
      if (!claude.isArray && artisyn?.isArray !== true) {
        await writeChunk(res, await this.bodies.valueText(tx, claude.logId));
      } else {
        await writeChunk(res, '[');
        const artisynWritten =
          artisyn?.isArray === true &&
          (await this.writeInner(
            res,
            this.bodies.innerText(
              tx,
              artisyn.logId,
              stripPersonal ? stripArtisynBodyText : undefined,
            ),
          ));
        if (claude.isArray) {
          await this.writeInner(
            res,
            this.bodies.innerText(tx, claude.logId),
            artisynWritten ? ',' : '',
          );
        }
        await writeChunk(res, ']');
      }

      // `parentSessionId` is the DB-authoritative immediate parent (session/agent) — the only
      // reliable source for the client's nesting tree; it is never derived from transcript content.
      await writeChunk(res, ',"subagents":[');
      let first = true;
      for (const row of rows) {
        if (row.logType !== 'claude-subagent' || row.bodyIsNull) continue;
        const body = await this.bodies.head(tx, row.logId);
        if (body === null) continue;
        await writeChunk(
          res,
          `${first ? '' : ','}{"sessionId":${JSON.stringify(row.sessionId)},"parentSessionId":${JSON.stringify(row.parentSessionId)},"agentDescription":${JSON.stringify(row.agentDescription)},"workflowPhase":${JSON.stringify(row.workflowPhase)},"logs":`,
        );
        if (body.isArray) {
          await writeChunk(res, '[');
          await this.writeInner(res, this.bodies.innerText(tx, row.logId));
          await writeChunk(res, ']');
        } else {
          await writeChunk(res, await this.bodies.valueText(tx, row.logId));
        }
        await writeChunk(res, '}');
        first = false;
      }
    });
    await writeChunk(res, `],${tailJson}}`);
    res.end();
  }

  /** Writes `prefix` and the pieces; nothing, and `false`, when there is no piece. */
  private async writeInner(
    res: Response,
    pieces: AsyncIterable<string>,
    prefix = '',
  ): Promise<boolean> {
    let written = false;
    for await (const piece of pieces) {
      await writeChunk(res, written ? piece : prefix + piece);
      written = true;
    }
    return written;
  }
}
