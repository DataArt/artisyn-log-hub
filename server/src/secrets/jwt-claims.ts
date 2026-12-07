/**
 * Decoded header and claims of a JWT finding (algorithm doc `secret-detection.md` rule 5,
 * `context.jwt`): what the owner needs to judge the token — who issued it to whom, when it
 * expires — and never the token: no signature, no raw part, only short scalar values.
 */
import type { SecretJwtContext } from './secret-types';

/** Rules whose value is a JWT. */
export const JWT_RULES: ReadonlySet<string> = new Set([
  'jwt',
  'supabase-service-role',
  'kubernetes-token',
]);

/** Longest string kept for one header field or claim. */
export const JWT_STRING_MAX = 200;
/** Budget of the whole `context.jwt` object, as JSON. */
export const JWT_CONTEXT_MAX = 2048;
/** Most entries kept for an array claim (`aud`, `scope`, `roles`). */
const JWT_ARRAY_MAX = 10;

/** Claims kept first, in this order; the rest follow in token order while the budget lasts. */
const FIRST_CLAIMS = ['iss', 'sub', 'aud', 'exp', 'iat', 'nbf', 'scope'];

type Scalar = string | number | boolean;
type ClaimValue = Scalar | string[];

function decodePart(part: string | undefined): Record<string, unknown> | null {
  if (!part) return null;
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(part, 'base64url').toString('utf8'),
    );
    return typeof parsed === 'object' &&
      parsed !== null &&
      !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** An opaque run that may be a credential: ≥ 20 token chars with a letter and a digit. */
const OPAQUE_RUN = /[A-Za-z0-9+/=_-]{20,}/g;

/**
 * A claim string as it may be stored: every opaque run that could be a credential (an AWS key id
 * inside a signed URL, a token, a UUID chain) replaced by its mask `head…tail (len N)`, then cut
 * to {@link JWT_STRING_MAX} chars. Never a full credential-shaped value.
 */
export function maskClaimText(s: string): string {
  const masked = s.replace(OPAQUE_RUN, (run) =>
    /[A-Za-z]/.test(run) && (/\d/.test(run) || /[A-Z0-9]{16,}/.test(run))
      ? `${run.slice(0, 4)}…${run.slice(-2)} (len ${run.length})`
      : run,
  );
  return masked.length > JWT_STRING_MAX
    ? `${masked.slice(0, JWT_STRING_MAX)}…`
    : masked;
}

function cut(s: string): string {
  return maskClaimText(s);
}

/**
 * Why a JWT finding needs no action: `expired` (its `exp` is before `nowMs`) or
 * `github-image-link` (a short-lived token GitHub puts in raw.githubusercontent.com image links);
 * null otherwise.
 */
export function jwtNoAction(
  jwt: SecretJwtContext,
  nowMs: number,
): 'expired' | 'github-image-link' | null {
  const exp = jwt.claims['exp'];
  if (typeof exp === 'number' && exp * 1000 < nowMs) return 'expired';
  const iss = jwt.claims['iss'];
  const aud = jwt.claims['aud'];
  const audText = Array.isArray(aud) ? aud.join(' ') : String(aud ?? '');
  if (iss === 'github.com' && /raw\.githubusercontent\.com/.test(audText))
    return 'github-image-link';
  return null;
}

/** A claim value kept as is (short scalar, or a short list of scalars), else null. */
function keptValue(v: unknown): ClaimValue | null {
  if (typeof v === 'string') return cut(v);
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'boolean') return v;
  if (
    Array.isArray(v) &&
    v.every((x) => typeof x === 'string' || typeof x === 'number')
  ) {
    return v.slice(0, JWT_ARRAY_MAX).map((x) => cut(String(x)));
  }
  return null;
}

/**
 * The header (`alg`, `typ`, `kid`) and the scalar claims of a JWT, each string cut to
 * {@link JWT_STRING_MAX} chars and the whole object kept under {@link JWT_CONTEXT_MAX} bytes of
 * JSON; null when the value does not decode.
 */
export function jwtContext(token: string): SecretJwtContext | null {
  const [h, p] = token.split('.');
  const header = decodePart(h);
  const payload = decodePart(p);
  if (header === null || payload === null) return null;
  const out: SecretJwtContext = { header: {}, claims: {} };
  for (const key of ['alg', 'typ', 'kid'] as const) {
    const v = header[key];
    if (typeof v === 'string') out.header[key] = cut(v);
  }
  const keys = [
    ...FIRST_CLAIMS.filter((k) => k in payload),
    ...Object.keys(payload).filter((k) => !FIRST_CLAIMS.includes(k)),
  ];
  for (const key of keys) {
    if (key.length > 64) continue;
    const v = keptValue(payload[key]);
    if (v === null) continue;
    const claims = { ...out.claims, [key]: v };
    if (JSON.stringify({ ...out, claims }).length <= JWT_CONTEXT_MAX) {
      out.claims = claims;
    }
  }
  return out;
}
