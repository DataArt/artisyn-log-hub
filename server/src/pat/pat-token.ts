import type { Request } from 'express';
import { parseApiKey } from '../api-keys/api-key.util';

/**
 * A personal access token (PAT) is `lhp_<slug: 6>-<part A: 26>-<part B: 26>`: a format-2 API-key
 * body behind a prefix that no other bearer credential has.
 */
export const PAT_PREFIX = 'lhp_';

const PAT_AUTHORIZATION = /^Bearer\s+(lhp_.*)$/i;

/**
 * The bearer value of the request when it starts with the PAT prefix, else null. The value may be
 * malformed: a request that claims to carry a PAT must never pass on another credential instead.
 */
export function presentedPat(req: Request): string | null {
  const match = PAT_AUTHORIZATION.exec(req.headers.authorization ?? '');
  return match?.[1].startsWith(PAT_PREFIX) ? match[1].trim() : null;
}

/** The parts of a well-formed PAT, else null. */
export function parsePat(
  raw: string,
): { slug: string; partA: string; partB: string } | null {
  if (!raw.startsWith(PAT_PREFIX)) return null;
  const parsed = parseApiKey(raw.slice(PAT_PREFIX.length));
  return parsed.format === 2 ? parsed : null;
}
