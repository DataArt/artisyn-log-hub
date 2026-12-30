// The HTTP client of the contract suite: one instance per actor, with a cookie jar. Plain
// `node:http`, no redirects followed; asks for a compressed answer, as a browser does.
import * as http from 'http';
import * as zlib from 'zlib';

export interface HttpResult {
  status: number;
  /** Parsed JSON; `{}` for an empty or text answer; the bytes of any other content type. */
  body: unknown;
  text: string;
  headers: http.IncomingHttpHeaders;
}

export interface HttpRequest {
  method: string;
  path: string;
  /** An array repeats the key; `undefined` values are left out. */
  query?: Record<string, unknown>;
  headers?: Record<string, string>;
  /** A string or a buffer is sent as is, anything else as JSON. */
  body?: unknown;
}

function queryString(query: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    for (const item of Array.isArray(value) ? (value as unknown[]) : [value]) {
      if (item === undefined) continue;
      if (
        typeof item !== 'string' &&
        typeof item !== 'number' &&
        typeof item !== 'boolean'
      ) {
        throw new Error(
          `Query parameter "${name}" must be a string, number or boolean`,
        );
      }
      params.append(name, String(item));
    }
  }
  return params.toString();
}

function decode(encoding: string | undefined, raw: Buffer): Buffer {
  if (raw.length === 0) return raw;
  if (encoding === 'gzip') return zlib.gunzipSync(raw);
  if (encoding === 'deflate') return zlib.inflateSync(raw);
  return raw;
}

function parseBody(contentType: string, raw: Buffer): unknown {
  if (raw.length === 0) return {};
  if (/[/+]json\b/i.test(contentType)) {
    return JSON.parse(raw.toString('utf8')) as unknown;
  }
  return /^text\//i.test(contentType) ? {} : raw;
}

export class HttpClient {
  private readonly cookies = new Map<string, string>();

  constructor(private readonly baseUrl: string) {}

  async request(req: HttpRequest): Promise<HttpResult> {
    const url = new URL(req.path, this.baseUrl);
    if (req.query) url.search = queryString(req.query);

    const headers = new Headers(req.headers);
    if (!headers.has('accept-encoding')) {
      headers.set('accept-encoding', 'gzip, deflate');
    }
    if (this.cookies.size > 0 && !headers.has('cookie')) {
      headers.set(
        'cookie',
        [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '),
      );
    }
    let payload: Buffer | undefined;
    if (req.body !== undefined) {
      const raw = Buffer.isBuffer(req.body) || typeof req.body === 'string';
      payload = Buffer.from(
        raw ? (req.body as Buffer | string) : JSON.stringify(req.body),
      );
      if (!headers.has('content-type')) {
        headers.set(
          'content-type',
          raw ? 'application/x-www-form-urlencoded' : 'application/json',
        );
      }
      if (!headers.has('content-length')) {
        headers.set('content-length', String(payload.length));
      }
    }

    const { res, raw } = await new Promise<{
      res: http.IncomingMessage;
      raw: Buffer;
    }>((resolve, reject) => {
      const outgoing = http.request(
        url,
        { method: req.method, headers: Object.fromEntries(headers) },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('error', reject);
          res.on('end', () => {
            try {
              const encoding = res.headers['content-encoding'];
              resolve({ res, raw: decode(encoding, Buffer.concat(chunks)) });
            } catch (err) {
              reject(err instanceof Error ? err : new Error(String(err)));
            }
          });
        },
      );
      outgoing.on('error', reject);
      outgoing.end(payload);
    });

    this.storeCookies(res.headers['set-cookie'] ?? []);
    return {
      status: res.statusCode ?? 0,
      body: parseBody(res.headers['content-type'] ?? '', raw),
      text: raw.toString('utf8'),
      headers: res.headers,
    };
  }

  private storeCookies(setCookie: string[]): void {
    for (const line of setCookie) {
      const [pair, ...attributes] = line.split(';').map((part) => part.trim());
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq);
      const expired = attributes.some((attribute) => {
        const [key, value = ''] = attribute.split('=');
        if (/^max-age$/i.test(key)) return Number(value) <= 0;
        return /^expires$/i.test(key) && Date.parse(value) <= Date.now();
      });
      if (expired) this.cookies.delete(name);
      else this.cookies.set(name, pair.slice(eq + 1));
    }
  }
}
