import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AdminService } from '../admin/admin.service';
import { ApiKeysService, type ApiKeyRow } from '../api-keys/api-keys.service';
import { IssueM2mApiKeyDto, RotateM2mApiKeyDto } from './dto/m2m-api-key.dto';
import { M2mAction } from './m2m-actions';
import type { M2mRequest } from './m2m-auth.middleware';
import { M2mCallerGuard } from './m2m-caller.guard';
import { createUnlessExists } from './m2m-create';
import { m2mConflict, m2mNotFound } from './m2m-errors';
import {
  M2mCursorPipe,
  M2mIdPipe,
  M2mLimitPipe,
  m2mPage,
  type M2mPage,
} from './m2m-paging';
import { requireAccount } from './m2m-user';
import { M2mWriteService } from './m2m-write.service';

/** An API key with which the Log Hub hooks upload sessions as its user. */
export interface M2mApiKey {
  /** Id of the key. A rotated key gets a new one. */
  id: number;
  /** Name of the key, unique among the user's keys. */
  name: string;
  /** First 6 characters of the key value, to recognise it. Not a secret. */
  slug: string;
  /** Time the key was issued or last rotated, ISO 8601. */
  createdAt: string;
  /** Time from which the key is refused, ISO 8601; null when it never expires. */
  expiresAt: string | null;
}

export interface M2mIssuedApiKey extends M2mApiKey {
  /** The value of the key. It is returned only here and cannot be read again. */
  key: string;
}

function toM2mApiKey(row: ApiKeyRow): M2mApiKey {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
  };
}

function keyNotFound() {
  return m2mNotFound('api_key_not_found', 'The user has no such API key');
}

function assertInFuture(expiresAt: Date | null): void {
  if (expiresAt !== null && expiresAt.getTime() <= Date.now()) {
    throw new BadRequestException({
      error: 'expiry_in_past',
      message:
        'The key would already be expired. Give an expiresAt later than now',
    });
  }
}

/** `text` has passed the DTO; a date that JavaScript cannot represent has not been noticed yet. */
function parseExpiry(text: string | null): Date | null {
  if (text === null) return null;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException({
      error: 'validation_failed',
      message: 'expiresAt is not a valid date and time',
    });
  }
  assertInFuture(date);
  return date;
}

/**
 * Only `hook` keys exist for this API. A `vscode` key signs its holder in as the user, so it is
 * neither listed nor found here.
 */
@Controller('api/m2m/v1/users/:userId/api-keys')
@UseGuards(M2mCallerGuard)
export class M2mApiKeysController {
  constructor(
    private readonly admin: AdminService,
    private readonly apiKeys: ApiKeysService,
    private readonly writes: M2mWriteService,
  ) {}

  /**
   * Lists the API keys a user uploads sessions with, expired ones included, oldest first. The key
   * values are never returned. Sign-in tokens of the VS Code extension are left out. 404
   * `user_not_found` for an unknown user.
   *
   * @param userId Id of the user.
   * @param limit Keys per page, 1 to 200, 50 by default. Another value answers 400.
   * @param cursor The `nextCursor` of the previous page. Without it the first page is returned.
   */
  @Get()
  @M2mAction('api-key.list')
  async list(
    @Param('userId', M2mIdPipe) userId: number,
    @Query('limit', M2mLimitPipe) limit: number,
    @Query('cursor', M2mCursorPipe) cursor?: number,
  ): Promise<M2mPage<M2mApiKey>> {
    await requireAccount(this.admin, userId);
    return m2mPage(
      { afterId: cursor, limit },
      (page) => this.apiKeys.listHookKeys(userId, page),
      toM2mApiKey,
    );
  }

  /**
   * Issues an API key with which the Log Hub hooks upload sessions as this user, who may never have
   * signed in. The answer is the only place where the value of the key appears. Hand it only to that
   * same user.
   *
   * 404 `user_not_found`. 409 `api_key_exists` with the key in `existing`, without its value, when
   * the user already has a key of this name; rotate it to get a new value. 409
   * `api_key_name_reserved` when a VS Code sign-in token has the name. 400 `expiry_in_past`.
   *
   * @param userId Id of the user.
   */
  @Post()
  @M2mAction('api-key.issue')
  async issue(
    @Req() req: M2mRequest,
    @Param('userId', M2mIdPipe) userId: number,
    @Body() dto: IssueM2mApiKeyDto,
  ): Promise<M2mIssuedApiKey> {
    const { email } = await requireAccount(this.admin, userId);
    const target = `${email} → ${dto.name}`;
    this.writes.setTarget(req, target);
    const expiresAt = parseExpiry(dto.expiresAt ?? null);

    return createUnlessExists(
      () => this.refuseExisting(userId, dto.name),
      () =>
        this.writes.run(req, 'api-key.issue', async () => {
          const issued = await this.apiKeys.issue(userId, dto.name, expiresAt);
          return {
            result: { ...toM2mApiKey(issued), key: issued.key },
            target,
            changed: true,
          };
        }),
    );
  }

  /**
   * Replaces an API key by a new one with the same name. The old value stops working at once, and
   * the key gets a new id. The answer is the only place where the new value appears.
   *
   * 404 `user_not_found` or `api_key_not_found`, the latter also for the id of a key that was
   * already rotated. 400 `expiry_in_past`, also when the old key has expired and no new `expiresAt`
   * is given.
   *
   * @param userId Id of the user.
   * @param keyId Id of the key.
   */
  @Post(':keyId/rotate')
  @HttpCode(200)
  @M2mAction('api-key.rotate')
  rotate(
    @Req() req: M2mRequest,
    @Param('userId', M2mIdPipe) userId: number,
    @Param('keyId', M2mIdPipe) keyId: number,
    @Body() dto: RotateM2mApiKeyDto = {},
  ): Promise<M2mIssuedApiKey> {
    return this.writes.run(req, 'api-key.rotate', async () => {
      const { old, target } = await this.findKey(req, userId, keyId);
      const expiresAt =
        dto.expiresAt === undefined
          ? old.expiresAt
          : parseExpiry(dto.expiresAt);
      assertInFuture(expiresAt);
      const issued = await this.apiKeys.rotateHookKey(userId, keyId, expiresAt);
      if (issued === null) throw keyNotFound();
      return {
        result: { ...toM2mApiKey(issued), key: issued.key },
        target,
        changed: true,
      };
    });
  }

  /**
   * Revokes an API key for good: uploads with it are refused at once. Sessions already uploaded
   * stay. 404 `user_not_found` or `api_key_not_found`.
   *
   * @param userId Id of the user.
   * @param keyId Id of the key.
   */
  @Delete(':keyId')
  @HttpCode(204)
  @M2mAction('api-key.revoke')
  revoke(
    @Req() req: M2mRequest,
    @Param('userId', M2mIdPipe) userId: number,
    @Param('keyId', M2mIdPipe) keyId: number,
  ): Promise<void> {
    return this.writes.run(req, 'api-key.revoke', async () => {
      const { target } = await this.findKey(req, userId, keyId);
      const revoked = await this.apiKeys.deleteHookKey(userId, keyId);
      if (revoked === null) throw keyNotFound();
      return { result: undefined, target, changed: true };
    });
  }

  private async findKey(req: M2mRequest, userId: number, keyId: number) {
    const { email } = await requireAccount(this.admin, userId);
    this.writes.setTarget(req, email);
    const old = await this.apiKeys.findHookKey(userId, keyId);
    if (old === null) throw keyNotFound();
    const target = `${email} → ${old.name}`;
    this.writes.setTarget(req, target);
    return { old, target };
  }

  private async refuseExisting(userId: number, name: string): Promise<void> {
    const existing = await this.apiKeys.findByName(userId, name);
    if (existing === null) return;
    if (existing.kind !== 'hook') {
      throw m2mConflict(
        'api_key_name_reserved',
        'A VS Code sign-in token of this user has this name. Choose another one',
      );
    }
    throw m2mConflict(
      'api_key_exists',
      'The user already has an API key with this name',
      toM2mApiKey(existing),
    );
  }
}
