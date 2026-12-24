import { Injectable } from '@nestjs/common';
import {
  M2M_TOKEN_HASHES_ENV,
  parseM2mTokenHashes,
  verifyM2mToken,
} from './m2m-token';

/** The M2M tokens this server was started with (`M2M_TOKEN_HASHES`, read once). */
@Injectable()
export class M2mTokenService {
  private readonly hashes = parseM2mTokenHashes(
    process.env[M2M_TOKEN_HASHES_ENV],
  );

  /** False when no token is configured: the M2M API does not exist on this server. */
  get configured(): boolean {
    return this.hashes.length > 0;
  }

  /** The non-secret ids of the configured tokens, in the order of the env var. */
  get tokenIds(): string[] {
    return this.hashes.map((hash) => hash.id);
  }

  /** The id of the token, or null when it is not one of the configured ones. */
  verify(rawToken: string): Promise<string | null> {
    return verifyM2mToken(rawToken, this.hashes);
  }
}
