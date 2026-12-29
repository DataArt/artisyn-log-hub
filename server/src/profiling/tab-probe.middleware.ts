import { readFile } from 'fs/promises';
import { join, posix } from 'path';
import { NotFoundException } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import type { ProfilingBridge } from './profiling-bridge';

const PROBE_PATH = '/profiling/tab-probe.js';
/** External, because the CSP allows no inline script. */
const PROBE_TAG = `<script src="${PROBE_PATH}"></script>`;

/** Decoded and normalized, as `express.static` looks a file up. */
function pathOf(url: string): string {
  const path = url.split('?')[0];
  try {
    return posix.normalize(decodeURIComponent(path));
  } catch {
    return path;
  }
}

function sendUncached(res: Response, type: 'html' | 'js', body: string): void {
  // `createPrecompressedStaticMiddleware` has already set these for the `.br` / `.gz` file.
  res.removeHeader('Content-Encoding');
  res.removeHeader('Vary');
  res.setHeader('Cache-Control', 'no-store');
  res.type(type).send(body);
}

/**
 * Serves the browser probe and adds its script tag to `index.html`. Only for a server in the
 * profiling mode. `publicDir` is the root of `ServeStaticModule`.
 */
export function createTabProbeMiddleware(
  { tabProbeFile }: ProfilingBridge,
  publicDir: string,
): (req: Request, res: Response, next: NextFunction) => Promise<void> {
  const indexFile = join(publicDir, 'index.html');
  /** Undefined when the client is not built (dev). */
  const readPage = async (): Promise<string | undefined> => {
    const html = await readFile(indexFile, 'utf8').catch(() => undefined);
    return html?.replace(/<head\b[^>]*>/i, `$&\n    ${PROBE_TAG}`);
  };

  return async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    // Not `req.url`: it may already name the precompressed file.
    const path = pathOf(req.originalUrl);

    if (path === PROBE_PATH) {
      const script = await readFile(tabProbeFile, 'utf8').catch(() => {
        throw new NotFoundException();
      });
      return sendUncached(res, 'js', script);
    }

    if (path === '/' || path === '/index.html') {
      const page = await readPage();
      return page === undefined ? next() : sendUncached(res, 'html', page);
    }

    // Which other paths get the page is known only to the fallback of ServeStaticModule, and it
    // answers with `sendFile`.
    // eslint-disable-next-line @typescript-eslint/unbound-method -- applied to `res` below
    const original = res.sendFile;
    res.sendFile = (file: string, ...rest: unknown[]): void => {
      const sendOriginal = () => {
        Reflect.apply(original, res, [file, ...rest]);
      };
      if (file !== indexFile) return sendOriginal();
      readPage()
        .then((page) =>
          page === undefined ? sendOriginal() : sendUncached(res, 'html', page),
        )
        .catch(next);
    };
    next();
  };
}
