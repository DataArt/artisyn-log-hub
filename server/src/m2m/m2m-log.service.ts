import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  OnApplicationShutdown,
} from '@nestjs/common';
import { desc, eq, lt, sql } from 'drizzle-orm';
import { sourceKey } from '../common/bounded-counter';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import {
  m2mLog,
  users,
  type M2mLogKind,
  type M2mRefusedReason,
} from '../database/schema';
import type { M2mActionId } from './m2m-actions';
import { m2mTargetText } from './m2m-log-text';

/** Refused calls of one address and reason in this window are one record. */
const REFUSED_WINDOW_MS = 10 * 60_000;
/** Most addresses with a record of their own per reason, window and worker. */
const REFUSED_MAX_ADDRESSES = 100;
/** Stands for every address over the cap. */
const OTHER_ADDRESSES = 'other';
const REFUSED_FLUSH_MS = 2_000;
const REFUSED_RETRY_MS = 30_000;
/** Counts that could not be written for this long are dropped, so memory stays bounded. */
const REFUSED_MAX_AGE_MS = 60 * 60_000;

const DEFAULT_RETENTION_DAYS = 365;
const DAY_MS = 24 * 60 * 60_000;

/** One call with a valid token. */
export interface M2mCallRecord {
  ip: string;
  tokenId: string;
  /** Null when the call failed before a route was found. */
  action: M2mActionId | null;
  target: string;
  /** HTTP status of the answer. */
  status: number;
}

export interface M2mLogItem {
  /** Id of the record; newer records have larger ids. */
  id: number;
  /**
   * `call`: a call with a valid token that changed something or failed. `refused`: calls refused
   * before they reached a route, combined per address, reason and 10 minutes. `switch`: an admin
   * turned the M2M API on or off.
   */
  kind: M2mLogKind;
  /** Time of the event, ISO 8601; of the first call for `refused`. */
  at: string;
  /** Time of the latest call counted in the record, ISO 8601; equals `at` for a single event. */
  lastAt: string;
  /**
   * Address of the caller. For `refused`, an IPv6 address is reduced to its /64 network, and
   * `other` stands for all addresses beyond the first 100 of a reason and 10 minutes.
   */
  ip: string;
  /**
   * Non-secret id of the token. Null for `switch` and when no valid token was sent; for `refused`
   * with the reason `m2m_disabled`, the token of the latest call.
   */
  tokenId: string | null;
  /**
   * Id from the `actions` list of `GET /api/v1/admin/m2m`. Null for `refused` and `switch`, and for
   * a call that failed before its route was found (unreadable body, unknown path).
   */
  action: string | null;
  /**
   * What the call was about, as text; for a failed call it may be the method and path. For `switch`
   * it is `on` or `off`. Null for `refused`.
   */
  target: string | null;
  /** HTTP status of the answer to a `call`; null for the other kinds. */
  status: number | null;
  /** The `error` code of a failed `call`; null when it succeeded and for the other kinds. */
  errorCode: string | null;
  /** Why calls were `refused`; null for the other kinds. */
  reason: M2mRefusedReason | null;
  /** Number of calls in the record; above 1 only for `refused`. */
  count: number;
  /** Email, at that time, of the admin who used the switch; null for the other kinds. */
  actorEmail: string | null;
}

export interface M2mLogPage {
  /** Newest first. */
  items: M2mLogItem[];
  /** Pass it as `before` to get the next, older page; null on the last page. */
  nextBefore: number | null;
}

interface RefusedCount {
  reason: M2mRefusedReason;
  windowStart: number;
  ip: string;
  tokenId: string | null;
  firstAt: number;
  lastAt: number;
  count: number;
}

/** An IPv4 caller of a dual-stack socket is recorded as plain IPv4, as in the refused records. */
function plainAddress(ip: string): string {
  return ip.replace(/^::ffff:(?=\d+\.)/i, '');
}

/** The history of the M2M API (`m2m_log`). It never holds a token, an API key or a password link. */
@Injectable()
export class M2mLogService
  implements BeforeApplicationShutdown, OnApplicationShutdown
{
  private readonly logger = new Logger(M2mLogService.name);

  private pending = new Map<string, RefusedCount>();
  /** Addresses with a record of their own in the current window, per reason. */
  private readonly addresses = new Map<
    M2mRefusedReason,
    { windowStart: number; seen: Set<string> }
  >();
  private timer: NodeJS.Timeout | null = null;
  private flushing: Promise<void> = Promise.resolve();

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  /** Call it inside the transaction of the change: then neither is stored without the other. */
  async recordChange(call: M2mCallRecord): Promise<void> {
    await this.insertCall(call, null);
  }

  /** Call it after the rollback of the failed change, outside its transaction. */
  async recordFailure(
    call: M2mCallRecord & { errorCode: string },
  ): Promise<void> {
    await this.insertCall(call, call.errorCode);
  }

  /** Call it inside the transaction that changes the switch. */
  async recordSwitch(
    userId: number,
    ip: string,
    enabled: boolean,
  ): Promise<void> {
    const [actor] = await this.db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId));
    await this.db.insert(m2mLog).values({
      kind: 'switch',
      ip: plainAddress(ip),
      target: enabled ? 'on' : 'off',
      actorUserId: userId,
      actorEmail: actor?.email ?? null,
    });
  }

  /**
   * Counts a refused call in memory; the counts are written every 2 seconds and at shutdown.
   * Anonymous callers therefore cause neither a query per call nor an unbounded number of records.
   */
  recordRefused(reason: M2mRefusedReason, ip: string, tokenId?: string): void {
    const now = Date.now();
    const windowStart = now - (now % REFUSED_WINDOW_MS);
    this.addPending({
      reason,
      windowStart,
      ip: this.recordedAddress(reason, windowStart, sourceKey(ip)),
      tokenId: tokenId ?? null,
      firstAt: now,
      lastAt: now,
      count: 1,
    });
    this.scheduleFlush(REFUSED_FLUSH_MS);
  }

  /** One page, newest first; `before` is the `nextBefore` of the previous page. */
  async list(before: number | undefined, limit: number): Promise<M2mLogPage> {
    const rows = await this.db
      .select()
      .from(m2mLog)
      .where(before === undefined ? undefined : lt(m2mLog.id, before))
      .orderBy(desc(m2mLog.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    return {
      items: page.map((row) => ({
        id: row.id,
        kind: row.kind,
        at: row.createdAt.toISOString(),
        lastAt: row.lastAt.toISOString(),
        ip: row.ip,
        tokenId: row.tokenId,
        action: row.action,
        target: row.target,
        status: row.status,
        errorCode: row.errorCode,
        reason: row.reason,
        count: row.count,
        actorEmail: row.actorEmail,
      })),
      nextBefore: rows.length > limit ? page[page.length - 1].id : null,
    };
  }

  /** Deletes the records older than `M2M_LOG_RETENTION_DAYS` and returns their number. */
  async deleteExpired(): Promise<number> {
    const configured = Number(process.env.M2M_LOG_RETENTION_DAYS);
    const days = configured > 0 ? configured : DEFAULT_RETENTION_DAYS;
    const result = await this.db
      .delete(m2mLog)
      .where(lt(m2mLog.createdAt, new Date(Date.now() - days * DAY_MS)));
    return result.rowCount ?? 0;
  }

  /** The HTTP server may wait long for open connections, so the counts so far are written first. */
  async beforeApplicationShutdown(): Promise<void> {
    await this.flushRefused();
  }

  /** No calls arrive any more, and the connection pool is closed only after this hook. */
  async onApplicationShutdown(): Promise<void> {
    await this.flushRefused();
    this.clearTimer();
  }

  private async insertCall(
    call: M2mCallRecord,
    errorCode: string | null,
  ): Promise<void> {
    await this.db.insert(m2mLog).values({
      kind: 'call',
      ip: plainAddress(call.ip),
      tokenId: call.tokenId,
      action: call.action,
      target: m2mTargetText(call.target),
      status: call.status,
      errorCode,
    });
  }

  private recordedAddress(
    reason: M2mRefusedReason,
    windowStart: number,
    address: string,
  ): string {
    let window = this.addresses.get(reason);
    if (window?.windowStart !== windowStart) {
      window = { windowStart, seen: new Set() };
      this.addresses.set(reason, window);
    }
    if (window.seen.has(address)) return address;
    if (window.seen.size >= REFUSED_MAX_ADDRESSES) return OTHER_ADDRESSES;
    window.seen.add(address);
    return address;
  }

  private addPending(entry: RefusedCount): void {
    // Sorted by this key, so concurrent workers lock the rows in one order.
    const key = `${entry.windowStart} ${entry.reason} ${entry.ip}`;
    const known = this.pending.get(key);
    if (known === undefined) {
      this.pending.set(key, entry);
      return;
    }
    const latest = entry.lastAt >= known.lastAt ? entry : known;
    this.pending.set(key, {
      ...known,
      tokenId: latest.tokenId,
      firstAt: Math.min(known.firstAt, entry.firstAt),
      lastAt: latest.lastAt,
      count: known.count + entry.count,
    });
  }

  private scheduleFlush(delayMs: number): void {
    if (this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flushRefused();
    }, delayMs);
    this.timer.unref();
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Never rejects. A flush that is already running is finished first. */
  private flushRefused(): Promise<void> {
    this.flushing = this.flushing.then(() => this.writePending());
    return this.flushing;
  }

  private async writePending(): Promise<void> {
    if (this.pending.size === 0) return;
    const batch = this.pending;
    this.pending = new Map();
    try {
      await this.upsertRefused(
        [...batch].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, row]) => row),
      );
    } catch (err) {
      const oldest = Date.now() - REFUSED_MAX_AGE_MS;
      let dropped = 0;
      for (const entry of batch.values()) {
        if (entry.lastAt >= oldest) this.addPending(entry);
        else dropped += entry.count;
      }
      this.logger.error(
        `Refused M2M calls could not be written to the log: ${err instanceof Error ? err.message : String(err)}` +
          (dropped > 0 ? ` (${dropped} old call(s) dropped)` : ''),
      );
      this.scheduleFlush(REFUSED_RETRY_MS);
    }
  }

  /** Adds the counts to the records of the same address, reason and window, of any worker. */
  private async upsertRefused(rows: RefusedCount[]): Promise<void> {
    await this.db
      .insert(m2mLog)
      .values(
        rows.map((row) => ({
          kind: 'refused' as const,
          createdAt: new Date(row.firstAt),
          lastAt: new Date(row.lastAt),
          ip: row.ip,
          tokenId: row.tokenId,
          reason: row.reason,
          windowStart: new Date(row.windowStart),
          count: row.count,
        })),
      )
      .onConflictDoUpdate({
        target: [m2mLog.ip, m2mLog.reason, m2mLog.windowStart],
        targetWhere: sql`kind = 'refused'`,
        set: {
          count: sql`${m2mLog.count} + excluded.count`,
          createdAt: sql`LEAST(${m2mLog.createdAt}, excluded.created_at)`,
          lastAt: sql`GREATEST(${m2mLog.lastAt}, excluded.last_at)`,
          tokenId: sql`CASE WHEN excluded.last_at >= ${m2mLog.lastAt} THEN excluded.token_id ELSE ${m2mLog.tokenId} END`,
        },
      });
  }
}
