import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AdminService, OAUTH_MODES } from '../admin/admin.service';
import { AuthService } from '../auth/auth.service';
import { MailService } from '../mail/mail.service';
import { UsersService } from '../users/users.service';
import { CreateM2mUserDto } from './dto/create-m2m-user.dto';
import { UpdateM2mUserDto } from './dto/update-m2m-user.dto';
import { M2mAction } from './m2m-actions';
import type { M2mCaller, M2mRequest } from './m2m-auth.middleware';
import { CurrentM2mCaller } from './m2m-caller.decorator';
import { M2mCallerGuard } from './m2m-caller.guard';
import { createUnlessExists } from './m2m-create';
import { m2mConflict } from './m2m-errors';
import {
  M2mCursorPipe,
  M2mFilterPipe,
  M2mIdPipe,
  M2mLimitPipe,
  m2mPage,
  type M2mPage,
} from './m2m-paging';
import {
  m2mUserNotFound,
  requireAccount,
  toM2mUser,
  type M2mUser,
} from './m2m-user';
import { M2mWriteService } from './m2m-write.service';

export interface M2mCreatedUser extends M2mUser {
  /**
   * What became of the set-password email: `sent`; `failed`, the account exists but the email did
   * not go out; `not_available`, this server sends no email in its auth mode; null, no email was
   * requested.
   */
  emailDelivery: 'sent' | 'failed' | 'not_available' | null;
}

@Controller('api/m2m/v1/users')
@UseGuards(M2mCallerGuard)
export class M2mUsersController {
  constructor(
    private readonly config: ConfigService,
    private readonly admin: AdminService,
    private readonly auth: AuthService,
    private readonly users: UsersService,
    private readonly mail: MailService,
    private readonly writes: M2mWriteService,
  ) {}

  /**
   * Lists all users of the server, disabled ones included, oldest account first.
   *
   * @param email Return only the user with exactly this email address, upper and lower case being
   *   equal. The list is empty when there is none.
   * @param limit Users per page, 1 to 200, 50 by default. Another value answers 400.
   * @param cursor The `nextCursor` of the previous page. Without it the first page is returned.
   */
  @Get()
  @M2mAction('user.list')
  list(
    @Query('limit', M2mLimitPipe) limit: number,
    @Query('cursor', M2mCursorPipe) cursor?: number,
    @Query('email', M2mFilterPipe) email?: string,
  ): Promise<M2mPage<M2mUser>> {
    return m2mPage(
      { afterId: cursor, limit },
      (page) => this.admin.listAccounts({ ...page, email }),
      toM2mUser,
    );
  }

  /**
   * Returns one user. 404 `user_not_found` for an unknown id.
   *
   * @param userId Id of the user.
   */
  @Get(':userId')
  @M2mAction('user.read')
  async read(@Param('userId', M2mIdPipe) userId: number): Promise<M2mUser> {
    return toM2mUser(await requireAccount(this.admin, userId));
  }

  /**
   * Creates a user before their first sign-in. The person later signs in to this same account: by
   * the normal sign-in when the server uses none or an identity provider, otherwise after setting a
   * password through the emailed link or "Forgot password?". The link goes only to the mailbox of the
   * person, never into an answer of this API. When the server sends no email, an admin makes a link
   * in the admin panel.
   *
   * 409 `user_exists` with the user in `existing` when the email is taken, whatever the other
   * attributes are; nothing is changed and no email is sent. 409 `no_admin_yet` for a `user` while
   * the server has no active admin: create the admin first. 403 `email_domain_not_allowed` when the
   * server accepts only certain email domains.
   */
  @Post()
  @M2mAction('user.create')
  async create(
    @Req() req: M2mRequest,
    @Body() dto: CreateM2mUserDto,
  ): Promise<M2mCreatedUser> {
    const email = dto.email.toLowerCase();
    const role = dto.role ?? 'user';
    const target = `${email} (${role})`;
    this.writes.setTarget(req, target);

    const sendEmail = dto.sendSetPasswordEmail === true;
    const mailAvailable = this.mail.isConfigured();
    const { account, link } = await createUnlessExists(
      () => this.refuseExisting(email),
      () =>
        this.writes.run(req, 'user.create', async () => {
          this.assertDomainAllowed(email);
          if (role === 'user' && !(await this.admin.hasActiveAdmin())) {
            throw m2mConflict(
              'no_admin_yet',
              'This server has no admin yet. Create a user with the role admin first',
            );
          }
          const { id } = await this.users.create(email, null, role);
          const link =
            sendEmail && mailAvailable
              ? await this.admin.issueSetPasswordLink(id, email)
              : null;
          const account = await requireAccount(this.admin, id);
          return { result: { account, link }, target, changed: true };
        }),
    );

    let emailDelivery: M2mCreatedUser['emailDelivery'] = null;
    if (sendEmail) {
      emailDelivery = mailAvailable
        ? await this.admin.sendSetPasswordLink(email, link)
        : 'not_available';
    }
    return { ...toM2mUser(account), emailDelivery };
  }

  /**
   * Changes the role, the email address or both; either all changes are stored or none. Values
   * equal to the stored ones change nothing. The user keeps their teams, repositories and API keys.
   *
   * A new email address ends the browser sessions of the user and cancels the password links
   * already sent. Sign-in tokens of the VS Code extension stay valid; disabling the user stops them.
   * In the auth mode `strict-managed` it also removes the password, so the person must set a new one
   * through "Forgot password?".
   *
   * 400 when neither field is given. 404 `user_not_found`. 409 `last_active_admin` when the only
   * enabled admin would lose the role. 409 `email_managed_by_idp` in `azure-oauth` and
   * `cognito-oauth`, where the identity provider owns the address. 409 `email_in_use` when another
   * user has it. 403 `email_domain_not_allowed` in `strict-managed`, when the server accepts only
   * certain email domains.
   *
   * @param userId Id of the user.
   */
  @Patch(':userId')
  @M2mAction('user.update')
  update(
    @Req() req: M2mRequest,
    @CurrentM2mCaller() caller: M2mCaller,
    @Param('userId', M2mIdPipe) userId: number,
    @Body() dto: UpdateM2mUserDto = {},
  ): Promise<M2mUser> {
    const { role } = dto;
    const email = dto.email?.toLowerCase();
    if (role === undefined && email === undefined) {
      throw new BadRequestException({
        error: 'validation_failed',
        message: 'At least one of role and email must be given',
      });
    }
    return this.writes.run(req, 'user.update', async () => {
      const before = await requireAccount(this.admin, userId);
      const wanted = [role, email].filter((value) => value !== undefined);
      const target = `${before.email} → ${wanted.join(', ')}`;
      this.writes.setTarget(req, target);

      let changed = false;
      // The role first: it locks the admins before this user, as disabling does.
      if (role !== undefined) {
        const outcome = await this.admin.changeRole(userId, role);
        if (outcome === 'not_found') throw m2mUserNotFound();
        if (outcome === 'last_active_admin') throw lastActiveAdmin();
        changed = outcome === 'changed';
      }
      if (email !== undefined && email !== before.email.toLowerCase()) {
        await this.changeEmail(userId, email, caller.ip);
        changed = true;
      }
      const after = await requireAccount(this.admin, userId);
      return { result: toM2mUser(after), target, changed };
    });
  }

  /**
   * Disables a user: they are signed out everywhere, can no longer sign in, and their API keys are
   * refused. Nothing is deleted. Disabling a disabled user changes nothing. 404 `user_not_found`.
   * 409 `last_active_admin` for the only enabled admin.
   *
   * @param userId Id of the user.
   */
  @Post(':userId/disable')
  @HttpCode(204)
  @M2mAction('user.disable')
  disable(
    @Req() req: M2mRequest,
    @CurrentM2mCaller() caller: M2mCaller,
    @Param('userId', M2mIdPipe) userId: number,
  ): Promise<void> {
    return this.writes.run(req, 'user.disable', async () => {
      const { email } = await requireAccount(this.admin, userId);
      this.writes.setTarget(req, email);
      const outcome = await this.admin.disableAccount(null, userId, caller.ip);
      if (outcome === 'not_found') throw m2mUserNotFound();
      if (outcome === 'last_active_admin') throw lastActiveAdmin();
      return {
        result: undefined,
        target: email,
        changed: outcome === 'disabled',
      };
    });
  }

  /**
   * Enables a disabled user: they can sign in again and their API keys work again. Enabling an
   * enabled user changes nothing. 404 `user_not_found`.
   *
   * @param userId Id of the user.
   */
  @Post(':userId/enable')
  @HttpCode(204)
  @M2mAction('user.enable')
  enable(
    @Req() req: M2mRequest,
    @CurrentM2mCaller() caller: M2mCaller,
    @Param('userId', M2mIdPipe) userId: number,
  ): Promise<void> {
    return this.writes.run(req, 'user.enable', async () => {
      const { email } = await requireAccount(this.admin, userId);
      this.writes.setTarget(req, email);
      const outcome = await this.admin.enableAccount(null, userId, caller.ip);
      if (outcome === 'not_found') throw m2mUserNotFound();
      return {
        result: undefined,
        target: email,
        changed: outcome === 'enabled',
      };
    });
  }

  private authMode(): string {
    return this.config.getOrThrow<string>('AUTH_MODE');
  }

  private async refuseExisting(email: string): Promise<void> {
    const [existing] = await this.admin.listAccounts({ email, limit: 1 });
    if (existing) {
      throw m2mConflict(
        'user_exists',
        'A user with this email already exists',
        toM2mUser(existing),
      );
    }
  }

  /** The rules of the admin panel's rename, without its checks of the acting admin. */
  private async changeEmail(
    userId: number,
    email: string,
    ip: string,
  ): Promise<void> {
    const mode = this.authMode();
    if (OAUTH_MODES.has(mode)) {
      throw m2mConflict(
        'email_managed_by_idp',
        `In the auth mode ${mode} the identity provider owns the email address`,
      );
    }
    if (mode === 'strict-managed') this.assertDomainAllowed(email);
    const outcome = await this.admin.changeEmail(null, userId, email, ip);
    if (outcome === 'not_found') throw m2mUserNotFound();
    if (outcome === 'in_use') {
      throw m2mConflict('email_in_use', 'Another user has this email address');
    }
  }

  private assertDomainAllowed(email: string): void {
    if (this.auth.isEmailDomainAllowed(email)) return;
    throw new ForbiddenException({
      error: 'email_domain_not_allowed',
      message: 'This server does not accept email addresses of this domain',
    });
  }
}

function lastActiveAdmin() {
  return m2mConflict(
    'last_active_admin',
    'This is the only active admin of the server',
  );
}
