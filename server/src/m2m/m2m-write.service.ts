import { Injectable } from '@nestjs/common';
import { runInTransaction } from '../database/ambient-transaction';
import type { M2mActionId } from './m2m-actions';
import type { M2mRequest } from './m2m-auth.middleware';
import { M2mLogService } from './m2m-log.service';

export interface M2mWriteOutcome<T> {
  result: T;
  /** Readable text for the log, e.g. `dev@example.com → Payments`. Never a secret. */
  target: string;
  /** False when the stored data already was as requested: then nothing is recorded. */
  changed: boolean;
}

/** Runs every changing M2M call. */
@Injectable()
export class M2mWriteService {
  constructor(private readonly log: M2mLogService) {}

  /** Names what the call is about, for the record of its failure. Never a secret. */
  setTarget(req: M2mRequest, target: string): void {
    if (req.m2m !== undefined) req.m2m.target = target;
  }

  /**
   * Runs `fn` in one transaction together with the record of the change: when the record cannot be
   * written, the change is rolled back and the call fails. An error of `fn` is rethrown, and the
   * failure is recorded where the error is answered (`M2mAuthMiddleware`).
   */
  async run<T>(
    req: M2mRequest,
    actionId: M2mActionId,
    fn: () => Promise<M2mWriteOutcome<T>>,
  ): Promise<T> {
    const caller = req.m2m;
    if (caller === undefined) throw new Error('Not an M2M call');
    return runInTransaction(async () => {
      const { result, target, changed } = await fn();
      if (changed) {
        await this.log.recordChange({
          ip: caller.ip,
          tokenId: caller.tokenId,
          action: actionId,
          target,
          // Nest sets the status of the route before it calls the handler.
          status: req.res?.statusCode ?? 200,
        });
      }
      return result;
    });
  }
}
