import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AnonymousErrorLog, safeLogText } from './anonymous-error-log';
import { requestSourceKey } from './bounded-counter';
import { getErrorAnswerHook } from './error-answer-hook';
import { hasSessionCookie } from './session-cookie';

/** Longest error message written to a log line. */
const MAX_LOGGED_MESSAGE_LENGTH = 1024;

/** True when no session user and no API-key user is attached to the request. */
function isAnonymous(request: Request): boolean {
  return request.user === undefined || request.user === null;
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);
  /** FR-32: anonymous 401/404 are counted and logged once per window, not per request. */
  private readonly anonymousErrors = new AnonymousErrorLog((line) =>
    this.logger.warn(line),
  );

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();

    let status: number;
    let message: string;
    let error: string | undefined;
    let retryAfterSeconds: number | undefined;
    let conflicts: unknown[] | undefined;
    let results: unknown[] | undefined;
    let field: string | undefined;
    let code: string | undefined;
    let ruleIndex: number | undefined;
    let position: number | undefined;
    let existing: object | undefined;
    // The thrower logs these answers itself as one count per window (FR-29 failed-key 429s).
    let aggregatedLog = false;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exceptionResponse = exception.getResponse();
      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
      } else if (
        typeof exceptionResponse === 'object' &&
        exceptionResponse !== null
      ) {
        const resp = exceptionResponse as Record<string, unknown>;
        if (Array.isArray(resp['message'])) {
          message = (resp['message'] as string[]).join(', ');
        } else {
          message =
            typeof resp['message'] === 'string'
              ? resp['message']
              : exception.message;
        }
        if (typeof resp['error'] === 'string') {
          error = resp['error'];
        }
        if (resp['aggregatedLog'] === true) {
          aggregatedLog = true;
        }
        if (typeof resp['retryAfterSeconds'] === 'number') {
          retryAfterSeconds = resp['retryAfterSeconds'];
        }
        // Zip import 409: the per-session conflict list travels in the body.
        if (Array.isArray(resp['conflicts'])) {
          conflicts = resp['conflicts'];
        }
        // Team secret pattern 400: the per-example check results (masks only) travel too.
        if (Array.isArray(resp['results'])) {
          results = resp['results'];
        }
        // Field-level validation errors (tool-monitoring config PUT): the offending field
        // (`tools[2].name`) and a machine-readable code travel in the body.
        if (typeof resp['field'] === 'string') {
          field = resp['field'];
        }
        if (typeof resp['code'] === 'string') {
          code = resp['code'];
        }
        // Session rules 400: which rule is invalid, and at which character.
        if (typeof resp['ruleIndex'] === 'number') {
          ruleIndex = resp['ruleIndex'];
        }
        if (typeof resp['position'] === 'number') {
          position = resp['position'];
        }
        // M2M 409: the object that already exists, with its id and current attributes.
        if (typeof resp['existing'] === 'object' && resp['existing'] !== null) {
          existing = resp['existing'];
        }
      } else {
        message = exception.message;
      }
    } else {
      // Handle Express-level errors (e.g. PayloadTooLargeError from body-parser)
      // that carry a status/statusCode property but are not HttpException instances.
      const rawStatus =
        (exception as { status?: number }).status ??
        (exception as { statusCode?: number }).statusCode;
      if (rawStatus && rawStatus >= 400 && rawStatus < 600) {
        status = rawStatus;
        message =
          exception instanceof Error ? exception.message : 'Request error';
      } else {
        status = HttpStatus.INTERNAL_SERVER_ERROR;
        message = 'Internal server error';
      }
    }

    // FR-32: the URL and message are caller-controlled — truncated, control characters escaped.
    const label = `${safeLogText(request.method, 16)} ${safeLogText(request.url)} → ${status}`;
    const logMessage = safeLogText(message, MAX_LOGGED_MESSAGE_LENGTH);
    if (status >= 500) {
      const stack =
        exception instanceof Error ? exception.stack : String(exception);
      const cause =
        exception instanceof Error && exception.cause instanceof Error
          ? exception.cause.message
          : undefined;
      const detail = cause ? ` | cause: ${cause}` : '';
      this.logger.error(`${label}: ${logMessage}${detail}`, stack);
    } else if ((status === 401 || status === 404) && isAnonymous(request)) {
      this.anonymousErrors.record(
        status,
        requestSourceKey(request),
        request.url,
      );
    } else if (status === 401) {
      const rawCookie = request.headers.cookie ?? '';
      const hasSid = hasSessionCookie(rawCookie);
      this.logger.warn(
        `${label}: ${logMessage} [cookie=${hasSid ? 'present' : 'absent'}]`,
      );
    } else if (status >= 400 && !aggregatedLog) {
      this.logger.warn(`${label}: ${logMessage}`);
    }

    if (retryAfterSeconds !== undefined) {
      response.setHeader('Retry-After', String(retryAfterSeconds));
    }
    const send = (answerError: string | undefined): void => {
      response.status(status).json({
        statusCode: status,
        message,
        ...(answerError ? { error: answerError } : {}),
        ...(conflicts ? { conflicts } : {}),
        ...(results ? { results } : {}),
        ...(field !== undefined ? { field } : {}),
        ...(code !== undefined ? { code } : {}),
        ...(ruleIndex !== undefined ? { ruleIndex } : {}),
        ...(position !== undefined ? { position } : {}),
        ...(existing !== undefined ? { existing } : {}),
      });
    };

    const hook = getErrorAnswerHook(request);
    if (hook === undefined) {
      send(error);
      return;
    }
    // Nest does not handle the rejection of an async filter, and an unhandled one ends the process.
    hook({ status, error })
      .then(send)
      .catch((err: unknown) => {
        this.logger.error(
          `${label}: the error answer could not be sent`,
          err instanceof Error ? err.stack : String(err),
        );
        response.destroy();
      });
  }
}
