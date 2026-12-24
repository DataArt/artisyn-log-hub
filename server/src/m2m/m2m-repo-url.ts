import { BadRequestException } from '@nestjs/common';
import { normalizeRepoUrl } from '../logs/repo-url-normalizer';

/** The indexes on the address hold at most about 2700 bytes; the stored form is ASCII. */
export const MAX_REPO_URL_LENGTH = 2000;

const WITH_SCHEME = /^(?:https?|ssh):\/\/[^\s/\\]/i;
const SCP_FORM = /^git@[^\s:/\\]+:[^\s\\]+$/;

/**
 * The stored form of a remote address, the same one ingest makes of a clone's remote, so the first
 * upload finds the row. 400 `repo_url_not_remote` for everything else: a local path is stored with
 * a user's email, and this API has no user.
 */
export function remoteRepoUrl(raw: string): string {
  const stored =
    WITH_SCHEME.test(raw) || SCP_FORM.test(raw) ? normalizeRepoUrl(raw) : null;
  if (stored === null || !hasHostAndPath(stored)) {
    throw new BadRequestException({
      error: 'repo_url_not_remote',
      message:
        'repoUrl must be the address of a git remote: http(s)://, ssh:// or git@host:path',
    });
  }
  // Escaping can make the stored form longer than the sent one.
  if (stored.length > MAX_REPO_URL_LENGTH) {
    throw new BadRequestException({
      error: 'validation_failed',
      message: `repoUrl must not be longer than ${MAX_REPO_URL_LENGTH} characters`,
    });
  }
  return stored;
}

/** Normalization returns text it cannot parse as it is. */
function hasHostAndPath(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname, pathname } = new URL(url);
  return protocol === 'https:' && hostname !== '' && pathname !== '/';
}
