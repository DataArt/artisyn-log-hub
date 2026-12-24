import { Injectable, Logger } from '@nestjs/common';
import { PassportSerializer } from '@nestjs/passport';
import { UsersService } from '../users/users.service';

/**
 * `strict-managed`: an account whose mailbox is not proven must not be signed in, whatever the
 * credential.
 */
export function isUnprovenInStrictManaged(user: {
  emailConfirmedAt: Date | null;
}): boolean {
  return process.env.AUTH_MODE === 'strict-managed' && !user.emailConfirmedAt;
}

@Injectable()
export class SessionSerializer extends PassportSerializer {
  private readonly logger = new Logger(SessionSerializer.name);

  constructor(private readonly usersService: UsersService) {
    super();
  }

  serializeUser(
    user: { id: number },
    done: (err: unknown, id: number) => void,
  ) {
    done(null, user.id);
  }

  async deserializeUser(
    id: number,
    done: (err: unknown, user: unknown) => void,
  ) {
    try {
      const user = await this.usersService.findById(id);
      if (!user) {
        this.logger.warn(
          `Session references deleted user id=${id} — session will be invalidated`,
        );
      }
      // FR-13: a disabled account's sessions stop counting at once (disabling also deletes
      // them; this covers a session that raced the delete).
      if (user && user.disabledAt !== null) {
        this.logger.warn(`Session of user id=${id} refused: account disabled`);
        done(null, null);
        return;
      }
      // strict-managed: same rule as login — a session (e.g. one from an
      // earlier auth mode) counts only for an account whose mailbox is proven.
      if (user && isUnprovenInStrictManaged(user)) {
        this.logger.warn(
          `Session of user id=${id} refused: email not verified (strict-managed)`,
        );
        done(null, null);
        return;
      }
      done(null, user);
    } catch (err) {
      this.logger.error(
        `Failed to deserialize session for user id=${id}`,
        err instanceof Error ? err.stack : String(err),
      );
      done(err, null);
    }
  }
}
