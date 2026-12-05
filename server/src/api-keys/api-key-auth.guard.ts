import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { getPrecheckedApiKeyUserId } from './api-key-precheck.middleware';
import { ApiKeysService } from './api-keys.service';

/**
 * Authenticates hook/ingest routes by `x-api-key`: 401 for a missing or invalid key, 429 with
 * `Retry-After` for a source over the failed-key limit (FR-29, see
 * `ApiKeysService.authenticateRequest`). On the routes `ApiKeyPrecheckMiddleware` covers
 * (FR-7) the key was already validated before the body was read, and that result is reused.
 */
@Injectable()
export class ApiKeyAuthGuard implements CanActivate {
  constructor(private readonly apiKeysService: ApiKeysService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { userId?: number }>();
    request.userId =
      getPrecheckedApiKeyUserId(request) ??
      (await this.apiKeysService.authenticateRequest(request));
    return true;
  }
}
