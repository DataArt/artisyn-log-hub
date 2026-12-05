import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isEmail } from 'class-validator';
import {
  and,
  asc,
  countDistinct,
  eq,
  inArray,
  isNotNull,
  isNull,
  max,
  min,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { MailService } from '../mail/mail.service';
import { AuthSessionsService } from '../auth/auth-sessions.service';
import { invalidateApiKeyCache } from '../cluster/api-key-cache-ipc';
import { logSecurityEvent } from '../common/security-event-log';
import type { EmailDelivery } from '../mail/mail.service';
import { getEmailLinkBaseUrl } from '../common/public-base-url';
import { maskEmail } from '../common/mask-email';
import { AuthService } from '../auth/auth.service';
import { resolveCognitoSettings } from '../auth/cognito/cognito-config';
import { EmailConfirmationTokensService } from '../auth/email-confirmation-tokens.service';
import { EmailSendRateLimitService } from '../auth/email-send-rate-limit.service';
import { TooManyRequestsException } from '../auth/exceptions/too-many-requests.exception';
import { SET_PASSWORD_LINK_TTL_MS } from '../auth/password-link-ttl';
import { buildResetUrl } from '../auth/password-link-url';
import { PasswordResetTokensService } from '../auth/password-reset-tokens.service';
import { PLACEHOLDER_IMPORT_USER_PASSWORD_HASH } from '../logs/logs.service';
import { UsersService } from '../users/users.service';
import { SessionsService } from '../sessions/sessions.service';
import { TeamsService } from '../teams/teams.service';
import { PartCacheService } from '../logs/part-cache/part-cache.service';
import { getDescendantSessionIds } from '../logs/session-tree.sql';
import { clearSessionTombstones } from '../sessions/session-tombstone.service';
import {
  deletePersonalRepo,
  deleteTeamRepo,
} from '../logs/budgets/budgets-cleanup';
import { DRIZZLE } from '../database/database.constants';
import type { DrizzleDb } from '../database/database.module';
import {
  emailConfirmationTokens,
  logRepositories,
  logs,
  passwordResetTokens,
  repositories,
  teamMembers,
  teamRepositories,
  teams,
  users,
} from '../database/schema/index';

export interface AdminAuthConfig {
  mode: string | undefined;
  smtp?: { host: string; port: number; from: string };
  azure?: {
    tenantId: string;
    clientId: string;
    redirectUri: string;
    authority: string;
  };
  /** `cognito-oauth` only; `COGNITO_CLIENT_SECRET` is never returned. */
  cognito?: {
    issuer: string;
    domain: string;
    clientId: string;
    redirectUri: string;
    logoutUri: string;
    scopes: string;
    identityProvider: string | null;
    emailClaim: string;
  };
}

export interface PendingRegistration {
  id: number;
  email: string;
  registeredAt: Date;
  tokenExpiresAt: Date;
}

export interface RepoRow {
  id: number | null;
  repoUrl: string;
  ownerEmail: string | null;
  sessionCount: number;
  rawUploadCount: number;
  logSize: number;
  maxUploadBytes: number | null;
  lastSession: Date | null;
  firstSeen: Date | null;
  /** Orphan rows (`id === null`) only — the `team_repositories` link they stand for. */
  teamId?: number;
  teamRepoId?: number;
  /**
   * Orphan rows: the linking team's name. Real rows: every team linking the URL,
   * comma-joined by name, or `null` when no team links it.
   */
  teamName?: string | null;
}

/** Member identity only — the admin "Set new owner" picker never sees session data. */
export interface AdminTeamMemberRow {
  userId: number;
  email: string;
  isOwner: boolean;
}

export interface TeamRow {
  id: number;
  name: string;
  ownerEmail: string;
  createdAt: Date;
  memberCount: number;
  repoCount: number;
}

export interface UserRow {
  id: number;
  email: string;
  role: string;
  createdAt: Date;
  teamCount: number;
  lastActivity: Date | null;
  /** A real password is stored (NULL and the import placeholder count as not set). */
  passwordSet: boolean;
  /** Created by a repository import (placeholder), not a real account — no set link. */
  imported: boolean;
  /** When the latest still-working admin-issued set-password link was created (resend cooldown), or null. */
  passwordLinkSentAt: Date | null;
  /** Display name from the identity provider (cognito-oauth), or null. */
  display_name: string | null;
  /** FR-13: when an admin disabled the account, or null (enabled). */
  disabledAt: Date | null;
  /** FR-13: the admin who disabled it, or null (enabled, or that admin was deleted). */
  disabledBy: { id: number; email: string } | null;
  /** FR-11: the account is bound to an IdP subject (Cognito `iss`+`sub`). */
  idpBound: boolean;
}

/** Auth modes where the IdP owns the email: an admin rename there was an account-takeover path. */
const OAUTH_MODES = new Set(['azure-oauth', 'cognito-oauth']);

/** `POST /api/v1/admin/users` response (auth mode `strict-managed`). */
export interface CreateAdminUserResponse {
  id: number;
  email: string;
  role: 'admin' | 'user';
  teamId: number | null;
  email_delivery: EmailDelivery;
}

export interface CreateProvisionedUserInput {
  email: string;
  role?: 'admin' | 'user';
  teamId?: number | null;
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: string }).code === '23505'
  );
}

function hasRealPassword(passwordHash: string | null): boolean {
  return (
    passwordHash !== null &&
    passwordHash !== PLACEHOLDER_IMPORT_USER_PASSWORD_HASH
  );
}

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly configService: ConfigService,
    private readonly usersService: UsersService,
    private readonly emailConfirmationTokensService: EmailConfirmationTokensService,
    private readonly mailService: MailService,
    private readonly sessionsService: SessionsService,
    private readonly teamsService: TeamsService,
    private readonly authService: AuthService,
    private readonly emailSendRateLimitService: EmailSendRateLimitService,
    private readonly passwordResetTokensService: PasswordResetTokensService,
    private readonly partCache: PartCacheService,
    private readonly authSessionsService: AuthSessionsService,
  ) {}

  /**
   * Strict-managed "Create user": the account is created with no password and
   * gets an emailed 24 h set-password link. Order: domain check → per-IP email
   * limit → duplicate check (409, nothing sent) → team check → insert user
   * (+ membership) in one transaction → issue token → send. A failed send
   * keeps the account (`email_delivery: 'failed'`, resend later).
   */
  async createProvisionedUser(
    dto: CreateProvisionedUserInput,
    adminUserId: number,
  ): Promise<CreateAdminUserResponse> {
    const email = dto.email.trim().toLowerCase();
    const role = dto.role ?? 'user';
    const teamId = dto.teamId ?? null;

    this.authService.assertEmailDomainAllowed(email, 'admin-create');
    await this.emailSendRateLimitService.consumeAdmin(adminUserId);

    if (await this.usersService.findByEmail(email)) {
      throw new ConflictException({
        error: 'email_already_registered',
        message: 'An account with this email already exists',
      });
    }

    if (teamId !== null) {
      const [team] = await this.db
        .select({ id: teams.id })
        .from(teams)
        .where(eq(teams.id, teamId));
      if (!team) {
        throw new BadRequestException({
          error: 'team_not_found',
          message: 'Team not found',
        });
      }
    }

    let userId: number;
    try {
      userId = await this.db.transaction(async (tx) => {
        const user = await this.usersService.create(email, null, role, tx);
        if (teamId !== null) {
          // Disclosure left unset, as the force-invite path: the user
          // acknowledges the access-mode disclosure at first login.
          await tx.insert(teamMembers).values({
            teamId,
            userId: user.id,
            canInvite: false,
          });
        }
        return user.id;
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException({
          error: 'email_already_registered',
          message: 'An account with this email already exists',
        });
      }
      throw err;
    }

    const email_delivery = await this.issueAndSendSetPasswordLink(
      userId,
      email,
    );
    this.logger.log(
      `Admin created user ${maskEmail(email)} (role ${role}${
        teamId !== null ? `, team ${teamId}` : ''
      }), set-password email ${email_delivery}`,
    );
    return { id: userId, email, role, teamId, email_delivery };
  }

  /**
   * Strict-managed "Resend link": a fresh 24 h set-password link for an
   * account that has no password yet; earlier links stop working.
   * 404 unknown user, 409 password already set / import placeholder /
   * malformed stored email, 429 within the cooldown.
   */
  async sendPasswordLink(
    userId: number,
    adminUserId: number,
  ): Promise<{ email_delivery: EmailDelivery }> {
    await this.emailSendRateLimitService.consumeAdmin(adminUserId);

    const user = await this.usersService.findById(userId);
    if (!user) {
      throw new NotFoundException({
        error: 'user_not_found',
        message: 'User not found',
      });
    }
    if (hasRealPassword(user.passwordHash)) {
      throw new ConflictException({
        error: 'password_already_set',
        message: 'This user has already set a password',
      });
    }
    // An import placeholder was never given to anyone, and its address came
    // from an uploaded archive, not from an admin — never mail a link to it.
    if (
      user.passwordHash === PLACEHOLDER_IMPORT_USER_PASSWORD_HASH ||
      !isEmail(user.email)
    ) {
      throw new ConflictException({
        error: 'not_a_provisioned_account',
        message:
          'This user was created by a repository import; create a real account for this email instead',
      });
    }

    const email_delivery = await this.issueAndSendSetPasswordLink(
      user.id,
      user.email,
    );
    this.logger.log(
      `Admin resent set-password link to ${maskEmail(user.email)}: ${email_delivery}`,
    );
    return { email_delivery };
  }

  /**
   * Admin "Rename email". Links already mailed to the old address stop
   * working (every mode): whoever reads that mailbox — e.g. a typo'd domain
   * — must not set the password of the corrected account. strict-managed
   * also applies the domain allow-list and makes the new mailbox prove
   * itself: the password and confirmation are cleared, so the person sets a
   * password through a link (the admin's "Resend link" or "Forgot
   * password?"). An admin cannot rename themselves there — a typo would lock
   * them out. Renaming to the same address changes nothing.
   *
   * One transaction holding the user row lock, the same lock link issuance
   * takes (`issueWithCooldown`), so a "Forgot password?" racing the rename
   * cannot mail a fresh link to the old address.
   */
  async renameUserEmail(
    callerId: number,
    userId: number,
    rawEmail: string,
    ip: string | null = null,
  ) {
    const email = rawEmail.trim().toLowerCase();
    const mode = this.configService.get<string>('AUTH_MODE') ?? '';
    // FR-12: with an external IdP the email is the IdP's; renaming a local account to a
    // victim's address used to hand that account to the victim's IdP identity.
    if (OAUTH_MODES.has(mode)) {
      throw new ConflictException({
        error: 'rename_not_allowed',
        message: `Email cannot be changed in ${mode} mode: the identity provider owns the address`,
      });
    }
    const strict = mode === 'strict-managed';
    if (!strict && callerId === userId) {
      throw new ConflictException({
        error: 'cannot_rename_self',
        message:
          'You cannot change your own email here — ask another administrator',
      });
    }
    if (strict) {
      if (callerId === userId) {
        throw new BadRequestException({
          error: 'cannot_rename_self',
          message:
            'In this mode you cannot change your own email — ask another administrator',
        });
      }
      this.authService.assertEmailDomainAllowed(email, 'admin-create');
    }

    const existing = await this.usersService.findByEmail(email);
    if (existing && existing.id !== userId) {
      if (existing.id === callerId) {
        // FR-12: renaming someone to the acting admin's own address.
        throw new ConflictException({
          error: 'cannot_rename_to_self',
          message: 'You cannot give another user your own email address',
        });
      }
      throw new ConflictException('Email already in use');
    }

    const renamed = await this.db
      .transaction(async (tx) => {
        const [current] = await tx
          .select({ email: users.email })
          .from(users)
          .where(eq(users.id, userId))
          .for('update');
        if (!current) throw new NotFoundException('User not found');

        const previousEmail = current.email;
        const changed = current.email.toLowerCase() !== email;
        if (changed) {
          await tx
            .update(users)
            .set({
              email,
              ...(strict ? { emailConfirmedAt: null, passwordHash: null } : {}),
            })
            .where(eq(users.id, userId));
          await tx
            .update(passwordResetTokens)
            .set({ usedAt: new Date() })
            .where(
              and(
                eq(passwordResetTokens.userId, userId),
                isNull(passwordResetTokens.usedAt),
              ),
            );
          await tx
            .update(emailConfirmationTokens)
            .set({ consumedAt: new Date() })
            .where(
              and(
                eq(emailConfirmationTokens.userId, userId),
                isNull(emailConfirmationTokens.consumedAt),
              ),
            );
        }
        // Explicit column list — the row goes back in the response body.
        const [row] = await tx
          .select({
            id: users.id,
            email: users.email,
            role: users.role,
            createdAt: users.createdAt,
          })
          .from(users)
          .where(eq(users.id, userId));
        return { row, changed, previousEmail };
      })
      .catch((err: unknown) => {
        if (isUniqueViolation(err)) {
          throw new ConflictException('Email already in use');
        }
        throw err;
      });

    if (renamed.changed) {
      // FR-12: the renamed user signs in again under the new address.
      await this.authSessionsService.deleteAllSessionsForUser(userId);
      logSecurityEvent({
        kind: 'email_renamed',
        actorUserId: callerId,
        targetUserId: userId,
        ip,
        detail: { from: renamed.previousEmail, to: email },
      });
      this.logger.log(
        `Admin renamed user id=${userId} to ${maskEmail(email)}; outstanding links retired${
          strict ? ', password and confirmation cleared' : ''
        }`,
      );
    }
    return renamed.row;
  }

  /** Issues a 24 h token (429 within the cooldown) and emails the set link. */
  private async issueAndSendSetPasswordLink(
    userId: number,
    email: string,
  ): Promise<EmailDelivery> {
    const result = await this.passwordResetTokensService.issueWithCooldown(
      userId,
      'set',
      SET_PASSWORD_LINK_TTL_MS,
      email,
    );
    if (result.status === 'cooldown') {
      throw new TooManyRequestsException(result.retryAfterSeconds);
    }
    if (result.status === 'stale') {
      throw new ConflictException({
        error: 'email_changed',
        message: "The user's email changed meanwhile — reload and try again",
      });
    }
    const url = buildResetUrl(result.token, this.logger, 'set');
    if (url === null) return 'failed';
    return this.mailService.sendSetPasswordEmail(email, url);
  }

  getAuthConfig(): AdminAuthConfig {
    const mode = this.configService.get<string>('AUTH_MODE');
    const response: AdminAuthConfig = { mode };

    // Only when SMTP applies to the mode and SMTP_HOST is set (Mode 3, or
    // Mode 2 with SMTP). No code defaults: the card shows the real settings.
    if (this.mailService.isConfigured()) {
      response.smtp = {
        host: this.configService.get<string>('SMTP_HOST') ?? '',
        port: Number(this.configService.get<string>('SMTP_PORT')),
        from: this.configService.get<string>('SMTP_FROM') ?? '',
      };
    }
    if (mode === 'azure-oauth') {
      const tenantId = this.configService.get<string>('AZURE_TENANT_ID', '');
      response.azure = {
        tenantId,
        clientId: this.configService.get<string>('AZURE_CLIENT_ID', ''),
        redirectUri: this.configService.get<string>('AZURE_REDIRECT_URI', ''),
        authority: this.configService.get<string>(
          'AZURE_AUTHORITY',
          `https://login.microsoftonline.com/${tenantId}/v2.0`,
        ),
      };
    }
    if (mode === 'cognito-oauth') {
      const cognito = resolveCognitoSettings(this.configService);
      response.cognito = {
        issuer: cognito.issuer,
        domain: cognito.domain,
        clientId: cognito.clientId,
        redirectUri: cognito.redirectUri,
        logoutUri: cognito.logoutUri,
        scopes: cognito.scopes,
        identityProvider: cognito.identityProvider,
        emailClaim: cognito.emailClaim,
      };
    }
    return response;
  }

  async getPendingRegistrations(): Promise<PendingRegistration[]> {
    const rows = await this.db
      .select({
        id: users.id,
        email: users.email,
        registeredAt: users.createdAt,
        tokenExpiresAt: max(emailConfirmationTokens.expiresAt),
      })
      .from(users)
      .innerJoin(
        emailConfirmationTokens,
        eq(emailConfirmationTokens.userId, users.id),
      )
      .where(
        and(
          isNotNull(users.passwordHash),
          isNull(users.emailConfirmedAt),
          isNull(emailConfirmationTokens.consumedAt),
        ),
      )
      .groupBy(users.id, users.email, users.createdAt)
      .orderBy(asc(users.createdAt))
      .execute();

    return rows
      .filter((r): r is typeof r & { tokenExpiresAt: Date } =>
        Boolean(r.tokenExpiresAt),
      )
      .map((r) => ({
        id: r.id,
        email: r.email,
        registeredAt: r.registeredAt,
        tokenExpiresAt: r.tokenExpiresAt,
      }));
  }

  /** 404 if the id no longer exists; 409 if already confirmed. */
  async resendPendingRegistration(
    userId: number,
  ): Promise<{ email_delivery: 'sent' | 'failed' }> {
    const user = await this.usersService.findById(userId);
    if (!user) throw new NotFoundException();
    if (user.emailConfirmedAt) throw new ConflictException();

    const result = await this.emailConfirmationTokensService.issueWithCooldown(
      user.id,
    );
    if (result.status === 'cooldown') {
      throw new TooManyRequestsException(result.retryAfterSeconds);
    }

    // Emailed link: PUBLIC_BASE_URL only, never the request Host.
    const base = getEmailLinkBaseUrl(this.logger);
    if (base === null) return { email_delivery: 'failed' };
    const confirmUrl = `${base}/#/confirm-email?token=${result.token}`;
    const email_delivery = await this.mailService.sendConfirmationEmail(
      user.email,
      confirmUrl,
    );
    return { email_delivery };
  }

  /** Same 404-vs-409 guard as resend — a since-confirmed account is not deleted. */
  async revokePendingRegistration(userId: number): Promise<void> {
    const user = await this.usersService.findById(userId);
    if (!user) throw new NotFoundException();
    if (user.emailConfirmedAt) throw new ConflictException();

    const deletedId = await this.usersService.deleteIfUnconfirmed(userId);
    if (deletedId === null) throw new NotFoundException();
  }

  async getRepos(): Promise<RepoRow[]> {
    const rows = await this.db
      .select({
        id: repositories.id,
        repoUrl: repositories.repoUrl,
        ownerEmail: users.email,
        rawUploadCount: countDistinct(logs.sessionId),
        sessionCount: sql<number>`(
          SELECT COUNT(DISTINCT l.session_id)
          FROM logs l
          INNER JOIN log_repositories lr ON lr.log_id = l.id AND lr.repo_id = ${repositories.id}
          INNER JOIN sessions s ON s.id = l.session_id AND s.deleted = false
          WHERE l.log_type = 'artisyn'
            AND l.first_prompt IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM logs cl
              WHERE cl.session_id = l.session_id
                AND cl.log_type = 'claude'
            )
        )`,
        // pg_column_size() reads the on-disk (TOASTed) representation directly;
        // octet_length(body::text) forces a full JSON re-serialization of every
        // row before summing, which is fine for small payloads but turns into a
        // multi-second scan once individual log bodies reach multi-MB size.
        logSize: sql<number>`COALESCE(SUM(pg_column_size(${logs.body})), 0)`,
        maxUploadBytes: max(repositories.maxUploadBytes),
        lastSession: max(logs.endTime),
        firstSeen: min(logs.startTime),
        teamName: sql<string | null>`(
          SELECT string_agg(t.name, ', ' ORDER BY t.name)
          FROM team_repositories tr
          INNER JOIN teams t ON t.id = tr.team_id
          WHERE tr.repo_url = ${repositories.repoUrl}
        )`,
      })
      .from(repositories)
      .innerJoin(users, eq(users.id, repositories.userId))
      .leftJoin(logRepositories, eq(logRepositories.repoId, repositories.id))
      .leftJoin(logs, eq(logs.id, logRepositories.logId))
      .groupBy(repositories.id, repositories.repoUrl, users.email)
      .orderBy(asc(repositories.repoUrl))
      .execute();

    const repoRows: RepoRow[] = rows.map((r) => ({
      id: r.id,
      repoUrl: r.repoUrl,
      ownerEmail: r.ownerEmail,
      rawUploadCount: Number(r.rawUploadCount),
      sessionCount: Number(r.sessionCount),
      logSize: Number(r.logSize),
      maxUploadBytes:
        r.maxUploadBytes !== null ? Number(r.maxUploadBytes) : null,
      lastSession: r.lastSession,
      firstSeen: r.firstSeen,
      teamName: r.teamName,
    }));

    const orphanRows = await this.db
      .select({
        teamRepoId: teamRepositories.id,
        repoUrl: teamRepositories.repoUrl,
        teamId: teamRepositories.teamId,
        teamName: teams.name,
      })
      .from(teamRepositories)
      .innerJoin(teams, eq(teams.id, teamRepositories.teamId))
      .leftJoin(
        repositories,
        eq(repositories.repoUrl, teamRepositories.repoUrl),
      )
      .where(isNull(repositories.id))
      .orderBy(asc(teamRepositories.repoUrl))
      .execute();

    const orphanRepoRows: RepoRow[] = orphanRows.map((r) => ({
      id: null,
      repoUrl: r.repoUrl,
      ownerEmail: null,
      rawUploadCount: 0,
      sessionCount: 0,
      logSize: 0,
      maxUploadBytes: null,
      lastSession: null,
      firstSeen: null,
      teamId: r.teamId,
      teamRepoId: r.teamRepoId,
      teamName: r.teamName,
    }));

    return [...repoRows, ...orphanRepoRows];
  }

  async removeRepo(repositoryId: number): Promise<void> {
    const repoRows = await this.db
      .select({ repoUrl: repositories.repoUrl })
      .from(repositories)
      .where(eq(repositories.id, repositoryId));
    if (!repoRows[0]) throw new NotFoundException('Repository not found');
    const { repoUrl } = repoRows[0];

    await this.db.transaction(async (tx) => {
      const allRepoRows = await tx
        .select({ id: repositories.id })
        .from(repositories)
        .where(eq(repositories.repoUrl, repoUrl));

      if (allRepoRows.length > 0) {
        const repoIds = allRepoRows.map((r) => r.id);

        const logRepoRows = await tx
          .select({ logId: logRepositories.logId })
          .from(logRepositories)
          .where(inArray(logRepositories.repoId, repoIds));

        const logIds = [...new Set(logRepoRows.map((r) => r.logId))];

        if (logIds.length > 0) {
          const logRows = await tx
            .select({ sessionId: logs.sessionId })
            .from(logs)
            .where(inArray(logs.id, logIds));

          const sessionIds = [
            ...new Set(
              logRows
                .map((r) => r.sessionId)
                .filter((id): id is number => id !== null),
            ),
          ];

          await tx.delete(logs).where(inArray(logs.id, logIds));
          this.partCache.removeLogFolders(logIds);

          // Only artisyn logs are linked through log_repositories, and a session
          // has at most one (logs is unique on session_id + log_type). With it
          // gone the session belongs to no repository, so remove the whole
          // family — its claude / claude-otel logs, stats and sub-agent sessions
          // would otherwise stay behind as unreachable rows.
          if (sessionIds.length > 0) {
            // includeDeleted: a soft-deleted sub-agent of the family is hard-deleted too.
            const descendants = await getDescendantSessionIds(tx, sessionIds, {
              includeDeleted: true,
            });
            const familyIds = [
              ...new Set([...sessionIds, ...[...descendants.values()].flat()]),
            ];
            await this.sessionsService.hardDeleteSessionsInTx(tx, familyIds);
          }
        }

        await tx.delete(repositories).where(eq(repositories.repoUrl, repoUrl));
      }

      // Fresh start (DD-29 of 2026-11-23-session-logs-streaming): the repository's deleted
      // sessions and their tombstones go too.
      await clearSessionTombstones(tx, { repositoryUrl: repoUrl });

      // Budgets are stored by URL with no FK (DD-13): every owner's personal budgets go too.
      await deletePersonalRepo(tx, repoUrl);

      const removedLinks = await tx
        .delete(teamRepositories) // team_repo_config rows go by FK cascade
        .where(eq(teamRepositories.repoUrl, repoUrl))
        .returning({ teamId: teamRepositories.teamId });
      for (const link of removedLinks) {
        await deleteTeamRepo(tx, link.teamId, repoUrl);
      }
    });
  }

  async getTeams(): Promise<TeamRow[]> {
    const rows = await this.db
      .select({
        id: teams.id,
        name: teams.name,
        ownerEmail: users.email,
        createdAt: teams.createdAt,
        memberCount: countDistinct(teamMembers.userId),
        repoCount: countDistinct(teamRepositories.id),
      })
      .from(teams)
      .innerJoin(users, eq(users.id, teams.ownerId))
      .leftJoin(teamMembers, eq(teamMembers.teamId, teams.id))
      .leftJoin(teamRepositories, eq(teamRepositories.teamId, teams.id))
      .groupBy(teams.id, teams.name, users.email, teams.createdAt)
      .orderBy(asc(teams.name))
      .execute();

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      ownerEmail: r.ownerEmail,
      createdAt: r.createdAt,
      memberCount: Number(r.memberCount),
      repoCount: Number(r.repoCount),
    }));
  }

  /** Members of `teamId` by identity only, ordered by email. 404 for an unknown team. */
  async getTeamMembers(teamId: number): Promise<AdminTeamMemberRow[]> {
    const [team] = await this.db
      .select({ ownerId: teams.ownerId })
      .from(teams)
      .where(eq(teams.id, teamId));
    if (!team) throw new NotFoundException('Team not found');

    const rows = await this.db
      .select({ userId: teamMembers.userId, email: users.email })
      .from(teamMembers)
      .innerJoin(users, eq(users.id, teamMembers.userId))
      .where(eq(teamMembers.teamId, teamId))
      .orderBy(asc(users.email))
      .execute();

    return rows.map((r) => ({
      userId: r.userId,
      email: r.email,
      isOwner: r.userId === team.ownerId,
    }));
  }

  /**
   * FR-8 "Set new owner": the one team action an admin has without being a member.
   * Same rule as the owner's own transfer — the new owner must already be a member
   * (400 otherwise); the previous owner stays a member. 404 for an unknown team.
   */
  async setTeamOwner(teamId: number, userId: number) {
    const [team] = await this.db
      .select({ ownerId: teams.ownerId })
      .from(teams)
      .where(eq(teams.id, teamId));
    if (!team) throw new NotFoundException('Team not found');

    return this.teamsService.transferOwnership(teamId, team.ownerId, userId);
  }

  /**
   * Deletes an orphan team link — a `team_repositories` row whose URL has no
   * `repositories` row (nothing was ever uploaded). Its `team_repo_config` goes by FK
   * cascade. 404 when the link is missing or is not an orphan: a linked repo with data
   * is removed only through {@link removeRepo}.
   */
  async removeOrphanTeamRepo(teamRepoId: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      const deleted = await tx
        .delete(teamRepositories)
        .where(
          and(
            eq(teamRepositories.id, teamRepoId),
            sql`NOT EXISTS (
              SELECT 1 FROM repositories r
              WHERE r.repo_url = ${teamRepositories.repoUrl}
            )`,
          ),
        )
        .returning({
          teamId: teamRepositories.teamId,
          repoUrl: teamRepositories.repoUrl,
        });
      if (deleted.length === 0) {
        throw new NotFoundException('Orphan team repository link not found');
      }
      await deleteTeamRepo(tx, deleted[0].teamId, deleted[0].repoUrl);
    });
  }

  /**
   * FR-13: cuts a user off at once without deleting anything. Their sessions are deleted, their
   * API keys answer 401 on the next request (cache entries dropped here and, through the primary,
   * in every worker; other tasks re-check the row within `API_KEY_CACHE_TTL_SECONDS`), and every
   * sign-in path refuses them. 409 for the caller themselves and for the last active admin.
   * Disabling an already disabled user changes nothing.
   */
  async disableUser(
    callerId: number,
    userId: number,
    ip: string | null,
  ): Promise<void> {
    if (callerId === userId) {
      throw new ConflictException('You cannot disable your own account');
    }
    const outcome = await this.db.transaction(async (tx) => {
      const [target] = await tx
        .select({
          id: users.id,
          email: users.email,
          role: users.role,
          disabledAt: users.disabledAt,
        })
        .from(users)
        .where(eq(users.id, userId))
        .for('update');
      if (!target) throw new NotFoundException('User not found');
      if (target.disabledAt !== null) return null;
      if (target.role === 'admin') {
        // Lock the active admins so two concurrent disables cannot both pass the count.
        const activeAdmins = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.role, 'admin'), isNull(users.disabledAt)))
          .for('update');
        if (activeAdmins.length <= 1) {
          throw new ConflictException('Cannot disable the last active admin');
        }
      }
      await tx
        .update(users)
        .set({ disabledAt: new Date(), disabledBy: callerId })
        .where(eq(users.id, userId));
      return target;
    });
    if (outcome === null) return;
    await this.authSessionsService.deleteAllSessionsForUser(userId);
    invalidateApiKeyCache({ userId });
    logSecurityEvent({
      kind: 'user_disabled',
      actorUserId: callerId,
      targetUserId: userId,
      ip,
      detail: { email: outcome.email },
    });
  }

  /** FR-13: re-enables a disabled user; their API keys work again (nothing was revoked). */
  async enableUser(
    callerId: number,
    userId: number,
    ip: string | null,
  ): Promise<void> {
    const [target] = await this.db
      .select({
        id: users.id,
        email: users.email,
        disabledAt: users.disabledAt,
      })
      .from(users)
      .where(eq(users.id, userId));
    if (!target) throw new NotFoundException('User not found');
    if (target.disabledAt === null) return;
    await this.db
      .update(users)
      .set({ disabledAt: null, disabledBy: null })
      .where(eq(users.id, userId));
    logSecurityEvent({
      kind: 'user_enabled',
      actorUserId: callerId,
      targetUserId: userId,
      ip,
      detail: { email: target.email },
    });
  }

  /**
   * FR-11 recovery: clears the account's Cognito `iss`+`sub` binding, so the next Cognito
   * sign-in with its email binds again (the IdP re-created the user with a new `sub`).
   */
  async clearIdentityBinding(
    callerId: number,
    userId: number,
    ip: string | null,
  ): Promise<void> {
    const [target] = await this.db
      .select({
        id: users.id,
        email: users.email,
        idpIssuer: users.idpIssuer,
        idpSubject: users.idpSubject,
      })
      .from(users)
      .where(eq(users.id, userId));
    if (!target) throw new NotFoundException('User not found');
    await this.db
      .update(users)
      .set({ idpIssuer: null, idpSubject: null })
      .where(eq(users.id, userId));
    logSecurityEvent({
      kind: 'idp_binding_cleared',
      actorUserId: callerId,
      targetUserId: userId,
      ip,
      detail: {
        email: target.email,
        issuer: target.idpIssuer,
        subject: target.idpSubject,
      },
    });
  }

  async getUsers(): Promise<UserRow[]> {
    const disabler = alias(users, 'disabler');
    const rows = await this.db
      .select({
        id: users.id,
        email: users.email,
        role: users.role,
        createdAt: users.createdAt,
        displayName: users.displayName,
        teamCount: countDistinct(teamMembers.teamId),
        lastActivity: max(logs.endTime),
        passwordSet: sql<boolean>`(${users.passwordHash} IS NOT NULL AND ${users.passwordHash} <> ${PLACEHOLDER_IMPORT_USER_PASSWORD_HASH})`,
        imported: sql<boolean>`(${users.passwordHash} IS NOT DISTINCT FROM ${PLACEHOLDER_IMPORT_USER_PASSWORD_HASH})`,
        passwordLinkSentAt:
          sql<Date | null>`(SELECT max(prt.created_at) FROM password_reset_tokens prt WHERE prt.user_id = ${users.id} AND prt.purpose = 'set' AND prt.used_at IS NULL)`.mapWith(
            (v: string | null) => (v === null ? null : new Date(v)),
          ),
        disabledAt: users.disabledAt,
        disabledById: disabler.id,
        disabledByEmail: disabler.email,
        idpBound: sql<boolean>`(${users.idpSubject} IS NOT NULL)`,
      })
      .from(users)
      .leftJoin(disabler, eq(disabler.id, users.disabledBy))
      .leftJoin(teamMembers, eq(teamMembers.userId, users.id))
      .leftJoin(logs, eq(logs.userId, users.id))
      .groupBy(
        users.id,
        users.email,
        users.role,
        users.createdAt,
        disabler.id,
        disabler.email,
      )
      .orderBy(asc(users.email))
      .execute();

    return rows.map((r) => ({
      id: r.id,
      email: r.email,
      role: r.role,
      createdAt: r.createdAt,
      teamCount: Number(r.teamCount),
      lastActivity: r.lastActivity,
      passwordSet: r.passwordSet === true,
      imported: r.imported === true,
      passwordLinkSentAt: r.passwordLinkSentAt,
      display_name: r.displayName,
      disabledAt: r.disabledAt,
      disabledBy:
        r.disabledById !== null && r.disabledByEmail !== null
          ? { id: r.disabledById, email: r.disabledByEmail }
          : null,
      idpBound: r.idpBound === true,
    }));
  }
}
