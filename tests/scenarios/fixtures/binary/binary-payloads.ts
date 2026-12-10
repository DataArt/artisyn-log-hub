/**
 * binary-payloads.ts — a synthetic Claude Code transcript that carries base64 binary payloads in
 * every shape of docs/tasks/todo/2026-12-10-strip-transcript-images/research/binary-shapes.md, for
 * the scenarios of the transcript binary stub (algorithm doc
 * docs/knowledgebase/algorithms/transcript-binary-stub.md): S-HOOK-01, S-COMPAT-01, S-INGEST-02,
 * S-REPO-09 and S-SESS-03.
 *
 * The three payloads are made up here (no real image): a 3×2 PNG, a 40×30 JPEG whose APP0 JFIF and
 * ~300-byte APP1 Exif segments sit before its SOF0 (the SOF ends near base64 char 444, far past the
 * 32 chars a PNG header needs) and a tiny PDF. Their stub values are pinned in {@link PAYLOADS}:
 * `bytes` = floor(len × 3 / 4) of the base64 string, width/height for PNG and JPEG only.
 *
 * {@link imageTranscript} places them as Claude Code does: a pasted image in the prompt line, a
 * `Read` of a PNG (tool_result `image` + `toolUseResult.file`), an MCP screenshot (tool_result
 * `image` + `toolUseResult[]`), a `Read` of a PDF (tool_result `document` + `toolUseResult.file`
 * without a media type), an `attachment.prompt[]` image and an `api-request-blob` copy next to a
 * thinking `signature` (not a payload). Only the two tool_result images count in the image stats.
 */

/** 3×2 PNG (signature, IHDR, IDAT, IEND). */
export const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAADklEQVR4nGNogAEGOAsAWhQJAbISPYcAAAAASUVORK5CYII=';

/** 40×30 JPEG: SOI, APP0 JFIF, APP1 Exif (300 B), SOF0, EOI. */
export const JPEG_B64 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/4QEuRXhpZgAATU0AKgAAAAg' +
  'A'.repeat(381) +
  '/8AAEQgAHgAoAwEiAAIRAQMRAf/Z';

/** A minimal PDF (no dimensions). */
export const PDF_B64 = 'JVBERi0xLjQKMSAwIG9iaiA8PCAvVHlwZSAvQ2F0YWxvZyA+PiBlbmRvYmoKdHJhaWxlciA8PCAvUm9vdCAxIDAgUiA+PgolJUVPRgo=';

/** A thinking signature: base64-looking, but never a payload (no `source.type`). */
export const THINKING_SIGNATURE = 'EqQBCkgIARABGAIiQPq0Zs9cVb3xLx3rLx4TqWmWd0NPx0n7tN8rG9bHkzYlq2XZp1Vb8vQ0RkL9cXcP0yZ7eW2kq9mJbH2rN4aT8xQ=';

/** What a stub of each payload carries. */
export interface StubInfo {
  bytes: number;
  width?: number;
  height?: number;
}

export const PAYLOADS: ReadonlyMap<string, StubInfo> = new Map([
  [PNG_B64, { bytes: 72, width: 3, height: 2 }],
  [JPEG_B64, { bytes: 345, width: 40, height: 30 }],
  [PDF_B64, { bytes: 78 }],
]);

/** Claude's vision estimate the Logs tab prints (`estimateImageInputTokens`, llm-call-math.md §4). */
export function visionTokens(width: number, height: number): number {
  const edge = Math.max(width, height);
  const scale = edge > 1568 ? 1568 / edge : 1;
  const w = scale === 1 ? width : Math.floor(width * scale);
  const h = scale === 1 ? height : Math.floor(height * scale);
  return Math.round((w * h) / 750 + 1024);
}

/** The images of {@link imageTranscript} that count in `session_stats` and the Logs tab (tool_result images). */
export const COUNTED_IMAGES = { count: 2, bytes: 72 + 345 } as const;

type Row = Record<string, unknown>;

const source = (mediaType: string, data: string) => ({ type: 'base64', media_type: mediaType, data });

/**
 * One user turn of `sessionId` with every payload shape. `prefix` makes the uuids unique when a
 * scenario appends a second copy to the same transcript; `at` is the turn's start.
 */
export function imageTranscript(sessionId: string, { prefix = 'img', at = new Date(Date.now() - 24 * 60 * 60 * 1000), prompt = 'Look at the screenshots' }: { prefix?: string; at?: Date; prompt?: string } = {}): Row[] {
  const t = (sec: number) => new Date(at.getTime() + sec * 1000).toISOString();
  const id = (n: string) => `${sessionId}-${prefix}-${n}`;
  const base = { sessionId, isSidechain: false };
  const assistant = (n: string, parent: string, sec: number, content: unknown[]) => ({
    ...base, type: 'assistant', uuid: id(n), parentUuid: id(parent), timestamp: t(sec),
    message: { id: `msg-${id(n)}`, role: 'assistant', model: 'claude-sonnet-4-6', usage: { input_tokens: 100, output_tokens: 20 }, content },
  });
  const result = (n: string, parent: string, sec: number, toolUseId: string, content: unknown[], toolUseResult: unknown) => ({
    ...base, type: 'user', uuid: id(n), parentUuid: id(parent), timestamp: t(sec),
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id(toolUseId), content }] },
    toolUseResult,
  });
  return [
    {
      ...base, type: 'user', uuid: id('u1'), timestamp: t(0),
      message: { role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image', source: source('image/png', PNG_B64) }] },
    },
    assistant('a1', 'u1', 2, [
      { type: 'tool_use', id: id('read-png'), name: 'Read', input: { file_path: 'shot.png' } },
      { type: 'tool_use', id: id('shot'), name: 'mcp__playwright__browser_take_screenshot', input: {} },
      { type: 'tool_use', id: id('read-pdf'), name: 'Read', input: { file_path: 'spec.pdf' } },
    ]),
    result('r1', 'a1', 3, 'read-png', [{ type: 'image', source: source('image/png', PNG_B64) }], {
      type: 'image',
      file: { base64: PNG_B64, type: 'image/png', originalSize: 70, dimensions: { originalWidth: 3, originalHeight: 2, displayWidth: 3, displayHeight: 2 } },
    }),
    result('r2', 'r1', 4, 'shot', [{ type: 'text', text: 'Screenshot taken' }, { type: 'image', source: source('image/jpeg', JPEG_B64) }], [
      { type: 'text', text: 'Screenshot taken' },
      { type: 'image', source: source('image/jpeg', JPEG_B64) },
    ]),
    result('r3', 'r2', 5, 'read-pdf', [{ type: 'document', source: source('application/pdf', PDF_B64) }], {
      type: 'pdf',
      file: { filePath: 'spec.pdf', base64: PDF_B64, originalSize: 78 },
    }),
    {
      ...base, type: 'attachment', uuid: id('at1'), parentUuid: id('r3'), timestamp: t(6),
      attachment: { type: 'queued_command', prompt: [{ type: 'text', text: 'and this one' }, { type: 'image', source: source('image/png', PNG_B64) }] },
    },
    {
      type: 'api-request-blob', sessionId, hash: `blob-${id('b1')}`, timestamp: t(6),
      message: {
        content: [
          { type: 'thinking', thinking: 'Comparing the images.', signature: THINKING_SIGNATURE },
          { type: 'tool_result', tool_use_id: id('shot'), content: [{ type: 'image', source: source('image/jpeg', JPEG_B64) }] },
          { type: 'image', source: source('image/png', PNG_B64) },
        ],
      },
    },
    assistant('a2', 'at1', 8, [{ type: 'text', text: 'Both screenshots show the login page.' }]),
  ];
}

function isObject(v: unknown): v is Row {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function stubOf(holder: Row, field: 'data' | 'base64', payload: string): Row {
  const info = PAYLOADS.get(payload);
  if (!info) throw new Error('unknown payload in a fixture transcript');
  return { ...holder, [field]: '', ...info };
}

function stubValue(value: unknown, parentKey: string | null): unknown {
  if (Array.isArray(value)) return value.map((v) => stubValue(v, null));
  if (!isObject(value)) return value;
  const out: Row = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === 'source' && isObject(child) && child.type === 'base64' && typeof child.data === 'string' && child.data !== '') {
      out[key] = stubOf(child, 'data', child.data);
    } else if (parentKey === 'toolUseResult' && key === 'file' && isObject(child) && typeof child.base64 === 'string' && child.base64 !== '') {
      out[key] = stubOf(child, 'base64', child.base64);
    } else {
      out[key] = stubValue(child, key);
    }
  }
  return out;
}

/**
 * The rows as they must be stored or sent after stubbing: every payload of {@link PAYLOADS}
 * emptied with its stub values appended, everything else unchanged (compare with `toEqual`, which
 * ignores key order — Postgres jsonb reorders keys anyway).
 */
export function stubbedRows(rows: readonly unknown[]): unknown[] {
  return rows.map((r) => stubValue(r, null));
}

/** Which of the three payloads still appear in `text` (an upload body or a stored body as JSON). */
export function payloadsIn(text: string): string[] {
  const names: Array<[string, string]> = [['png', PNG_B64], ['jpeg', JPEG_B64], ['pdf', PDF_B64]];
  return names.filter(([, b64]) => text.includes(b64)).map(([name]) => name);
}
