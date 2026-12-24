import type { Request } from 'express';

/** The error answer `HttpExceptionFilter` is about to send. */
export interface ErrorAnswer {
  status: number;
  /** The machine-readable code, or whatever text the thrower put into `error`. */
  error?: string;
}

/** Awaited before the answer goes out; returns the `error` to send. Must not reject. */
export type ErrorAnswerHook = (answer: ErrorAnswer) => Promise<string>;

const hooks = new WeakMap<Request, ErrorAnswerHook>();

/**
 * Registers what must happen before this request is answered with an error, whichever step fails:
 * a middleware, a pipe, a handler or the router itself. A second call replaces the hook.
 */
export function setErrorAnswerHook(req: Request, hook: ErrorAnswerHook): void {
  hooks.set(req, hook);
}

export function getErrorAnswerHook(req: Request): ErrorAnswerHook | undefined {
  return hooks.get(req);
}
