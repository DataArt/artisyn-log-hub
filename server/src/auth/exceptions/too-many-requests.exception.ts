import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * 429 with a Retry-After value carried in the response body as
 * `retryAfterSeconds` — HttpExceptionFilter reads that field and sets the
 * actual `Retry-After` response header (see http-exception.filter.ts).
 *
 * `aggregatedLog: true` tells the filter not to write a line for this answer, because the
 * thrower already logs such answers as one count per window (the FR-29 failed-key throttle).
 * `error` is the machine-readable reason in the answer.
 */
export class TooManyRequestsException extends HttpException {
  constructor(
    retryAfterSeconds: number,
    options: { aggregatedLog?: boolean; error?: string } = {},
  ) {
    super(
      {
        message: 'Too Many Requests',
        retryAfterSeconds,
        ...(options.error ? { error: options.error } : {}),
        ...(options.aggregatedLog ? { aggregatedLog: true } : {}),
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
