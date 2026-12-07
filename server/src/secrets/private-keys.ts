/**
 * FR-2a private key detector: a PEM / OpenSSH / PGP header followed by at least one body line,
 * or a PuTTY key with a `Private-Lines:` body. Works on cut-off blocks and on blocks whose line
 * breaks are written as a literal `\n` (a key pasted into JSON).
 */

/** Minimum length of a body line that makes a header a key (FR-2a). */
export const PRIVATE_KEY_MIN_LINE = 40;

export interface PrivateKeyMatch {
  start: number;
  end: number;
  /** e.g. `RSA PRIVATE KEY`, `PGP PRIVATE KEY BLOCK`, `PuTTY ssh-rsa PRIVATE KEY`. */
  keyType: string;
  /** Base64 body with every line break removed; the fingerprint input. */
  body: string;
  encrypted: boolean;
}

/** A line break: a real one or a literal backslash-n / backslash-r-backslash-n. */
const BR = String.raw`(?:\r?\n|\\r\\n|\\n)`;

const PEM_HEADER = new RegExp(
  String.raw`-----BEGIN ((?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----`,
  'g',
);
const PUTTY_HEADER = /PuTTY-User-Key-File-\d+:\s*([\w@.-]+)/g;

/** A header line inside the PEM block (`Proc-Type:`, `DEK-Info:`, PGP `Version:`, `Comment:`). */
const PEM_META_LINE = new RegExp(String.raw`^[A-Za-z-]+:[^\r\n\\]*${BR}`);
const BLANK_LINE = new RegExp(String.raw`^[ \t]*${BR}`);
const BODY_LINE = new RegExp(
  String.raw`^[ \t]*([A-Za-z0-9+/=]+)[ \t]*(?:${BR}|$)`,
);
const LEADING_BREAK = new RegExp(String.raw`^${BR}`);

/** Reads consecutive base64 lines from `pos`; returns the body and where it ended. */
function readBody(
  text: string,
  pos: number,
  maxLines: number,
): { body: string; end: number; firstLine: number } {
  let body = '';
  let end = pos;
  let firstLine = 0;
  let lines = 0;
  while (lines < maxLines) {
    const m = BODY_LINE.exec(text.slice(end, end + 200));
    if (!m) break;
    if (lines === 0) firstLine = m[1].length;
    body += m[1];
    // The `end` of a body is the end of the base64 characters, not of the line break after them.
    const lineStart = end + m[0].indexOf(m[1]);
    end += m[0].length;
    lines++;
    if (m[1].length < PRIVATE_KEY_MIN_LINE) {
      end = lineStart + m[1].length;
      break;
    }
    if (!/(?:\r?\n|\\r\\n|\\n)$/.test(m[0])) break;
  }
  return { body, end, firstLine };
}

function skipMeta(
  text: string,
  pos: number,
): { pos: number; encrypted: boolean } {
  let encrypted = false;
  for (let i = 0; i < 6; i++) {
    const chunk = text.slice(pos, pos + 300);
    const meta = PEM_META_LINE.exec(chunk);
    if (meta) {
      if (/ENCRYPTED/i.test(meta[0])) encrypted = true;
      pos += meta[0].length;
      continue;
    }
    const blank = BLANK_LINE.exec(chunk);
    if (blank) {
      pos += blank[0].length;
      continue;
    }
    break;
  }
  return { pos, encrypted };
}

export function findPrivateKeys(text: string): PrivateKeyMatch[] {
  const out: PrivateKeyMatch[] = [];
  if (!text.includes('PRIVATE KEY') && !text.includes('PuTTY-User-Key-File'))
    return out;

  for (const m of text.matchAll(PEM_HEADER)) {
    const start = m.index;
    let pos = start + m[0].length;
    const br = LEADING_BREAK.exec(text.slice(pos, pos + 6));
    if (!br) continue;
    pos += br[0].length;
    const meta = skipMeta(text, pos);
    const { body, end, firstLine } = readBody(text, meta.pos, 10000);
    if (firstLine < PRIVATE_KEY_MIN_LINE) continue;
    const keyType = m[1];
    out.push({
      start,
      end,
      keyType,
      body,
      encrypted: keyType.startsWith('ENCRYPTED') || meta.encrypted,
    });
  }

  for (const m of text.matchAll(PUTTY_HEADER)) {
    const start = m.index;
    const window = text.slice(start, start + 20000);
    const lines = /Private-Lines:\s*(\d+)/.exec(window);
    if (!lines) continue;
    const enc = /Encryption:\s*([\w-]+)/.exec(window);
    let pos = start + lines.index + lines[0].length;
    const br = LEADING_BREAK.exec(text.slice(pos, pos + 6));
    if (!br) continue;
    pos += br[0].length;
    const { body, end, firstLine } = readBody(text, pos, Number(lines[1]) || 1);
    if (firstLine < PRIVATE_KEY_MIN_LINE) continue;
    out.push({
      start,
      end,
      keyType: `PuTTY ${m[1]} PRIVATE KEY`,
      body,
      encrypted: !!enc && enc[1] !== 'none',
    });
  }
  return out;
}
