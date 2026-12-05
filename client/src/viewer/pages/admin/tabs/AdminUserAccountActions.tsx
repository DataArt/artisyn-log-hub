import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AuthMode } from '../../../../models/auth';
import type { AdminUser } from '../../../../models/admin';
import {
  clearAdminUserIdentityBinding,
  disableAdminUser,
  enableAdminUser,
} from '../../../api';
import { Badge } from '../../../ui/badge';
import { Button } from '../../../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../ui/tooltip';
import type { AdminUsersNoticeValue } from './AdminUsersNotice';

/** FR-12: in these modes the identity provider owns the address, so the server refuses a rename. */
const IDP_OWNED_EMAIL_MODES: ReadonlySet<AuthMode> = new Set([
  'azure-oauth',
  'cognito-oauth',
]);

/** The four effects of disabling an account (FR-13), as the confirm dialog lists them. */
export const DISABLE_USER_EFFECTS = [
  'Signs the user out of every browser now.',
  'Their API keys stop working (hooks get 401); keys are kept.',
  'Sign-in is refused until you enable them.',
  'Sessions, logs and team memberships are kept.',
];

export function isUserDisabled(user: AdminUser): boolean {
  return user.disabledAt != null;
}

function formatDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
}

/** "active", or "disabled" with since / by lines. */
export function UserStatusCell({ user }: { user: AdminUser }) {
  if (!isUserDisabled(user)) {
    return (
      <Badge variant="success" data-testid="admin-user-status">
        active
      </Badge>
    );
  }
  return (
    <div className="flex flex-col gap-0.5" data-testid="admin-user-status">
      <Badge variant="destructive">disabled</Badge>
      {user.disabledAt && (
        <span className="text-xs text-muted-foreground">
          since {formatDay(user.disabledAt)}
        </span>
      )}
      {user.disabledBy && (
        <span className="text-xs text-muted-foreground">
          by {user.disabledBy.email}
        </span>
      )}
    </div>
  );
}

function DisabledWithReason({
  label,
  reason,
  variant = 'outline',
}: {
  label: string;
  reason: string;
  variant?: 'outline' | 'destructive';
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span>
          <Button variant={variant} size="sm" disabled>
            {label}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{reason}</TooltipContent>
    </Tooltip>
  );
}

/**
 * "Rename Email", or the same button disabled with the reason (FR-12): the identity provider owns
 * the address in OAuth modes, and an admin cannot rename their own account.
 */
export function RenameEmailButton({
  user,
  isSelf,
  authMode,
  onRename,
}: {
  user: AdminUser;
  isSelf: boolean;
  authMode: AuthMode | undefined;
  onRename: (user: AdminUser) => void;
}) {
  if (authMode !== undefined && IDP_OWNED_EMAIL_MODES.has(authMode)) {
    return (
      <DisabledWithReason
        label="Rename Email"
        reason={`Email cannot be changed in ${authMode} mode: the identity provider owns the address`}
      />
    );
  }
  if (isSelf) {
    return (
      <DisabledWithReason
        label="Rename Email"
        reason="You cannot change your own email here — ask another administrator"
      />
    );
  }
  return (
    <Button variant="outline" size="sm" onClick={() => onRename(user)}>
      Rename Email
    </Button>
  );
}

/** Disable (with the confirm dialog) for an active user, Enable for a disabled one. */
export function DisableToggleButton({
  user,
  isSelf,
  isPending,
  onDisable,
  onEnable,
}: {
  user: AdminUser;
  isSelf: boolean;
  isPending: boolean;
  onDisable: (user: AdminUser) => void;
  onEnable: (user: AdminUser) => void;
}) {
  if (isUserDisabled(user)) {
    return (
      <Button
        variant="outline"
        size="sm"
        disabled={isPending}
        onClick={() => onEnable(user)}
      >
        Enable
      </Button>
    );
  }
  if (isSelf) {
    return (
      <DisabledWithReason
        label="Disable"
        reason="You cannot disable your own account"
        variant="destructive"
      />
    );
  }
  return (
    <Button
      variant="outline"
      size="sm"
      className="text-destructive hover:text-destructive"
      disabled={isPending}
      onClick={() => onDisable(user)}
    >
      Disable
    </Button>
  );
}

/** FR-11 recovery, shown only for an account bound to an identity-provider subject. */
export function ClearBindingButton({
  user,
  isPending,
  onClear,
}: {
  user: AdminUser;
  isPending: boolean;
  onClear: (user: AdminUser) => void;
}) {
  if (user.idpBound !== true) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={isPending}
          onClick={() => onClear(user)}
        >
          Clear sign-in binding
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        For a user the identity provider re-created: their next sign-in binds
        the account again
      </TooltipContent>
    </Tooltip>
  );
}

/** The four-effect confirm before disabling an account (FR-13). */
export function DisableUserDialog({
  user,
  authMode,
  onConfirm,
  onCancel,
}: {
  user: AdminUser | null;
  authMode: AuthMode | undefined;
  onConfirm: (user: AdminUser) => void;
  onCancel: () => void;
}) {
  return (
    <Dialog
      open={user !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent showCloseButton={false} data-testid="disable-user-dialog">
        <DialogHeader>
          <DialogTitle>Disable {user?.email}?</DialogTitle>
          <DialogDescription>
            The account stays; nothing is deleted.
          </DialogDescription>
        </DialogHeader>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm">
          {DISABLE_USER_EFFECTS.map((effect) => (
            <li key={effect}>{effect}</li>
          ))}
        </ul>
        {authMode === 'cognito-oauth' && (
          <p className="text-xs text-muted-foreground">
            Offboarding: also remove the user in Cognito.
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              if (user) onConfirm(user);
            }}
          >
            Disable
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function failureText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/** Disable / enable / clear-binding mutations; each result is reported through `setNotice`. */
export function useUserAccountMutations(
  setNotice: (notice: AdminUsersNoticeValue) => void,
) {
  const queryClient = useQueryClient();
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: ['admin-users'] });

  const disable = useMutation({
    mutationFn: (user: AdminUser) => disableAdminUser(user.id),
    onSuccess: (_r, user) => {
      refresh();
      setNotice({
        tone: 'success',
        text: `${user.email} is disabled: signed out, API keys stopped, sign-in refused.`,
      });
    },
    onError: (err) =>
      setNotice({
        tone: 'warning',
        text: failureText(err, 'Could not disable the user.'),
      }),
  });

  const enable = useMutation({
    mutationFn: (user: AdminUser) => enableAdminUser(user.id),
    onSuccess: (_r, user) => {
      refresh();
      setNotice({ tone: 'success', text: `${user.email} is enabled again.` });
    },
    onError: (err) =>
      setNotice({
        tone: 'warning',
        text: failureText(err, 'Could not enable the user.'),
      }),
  });

  const clearBinding = useMutation({
    mutationFn: (user: AdminUser) => clearAdminUserIdentityBinding(user.id),
    onSuccess: (_r, user) => {
      refresh();
      setNotice({
        tone: 'success',
        text: `Sign-in binding cleared for ${user.email}: their next sign-in binds the account again.`,
      });
    },
    onError: (err) =>
      setNotice({
        tone: 'warning',
        text: failureText(err, 'Could not clear the sign-in binding.'),
      }),
  });

  return {
    disable,
    enable,
    clearBinding,
    isPending: disable.isPending || enable.isPending || clearBinding.isPending,
  };
}
