import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ColumnDef, Row } from '@tanstack/react-table';
import type { AdminUser } from '../../../../models/admin';
import {
  adminDeleteUser,
  adminGenerateResetLink,
  fetchAdminUsers,
  updateAdminUserRole,
} from '../../../api';
import { useDebounce } from '../../../hooks/useDebounce';
import { useAuthConfig } from '../../../hooks/useAuthConfig';
import { useAuth } from '../../../context/AuthContext';
import { PageState } from '../../../components/PageState';
import { DateTime } from '../../../components/DateTime';
import { AdminDataTable } from '../AdminDataTable';
import { Badge } from '../../../ui/badge';
import { Button } from '../../../ui/button';
import { ConfirmDialog } from '../../../ui/confirm-dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../ui/tooltip';
import { UserPatSwitch } from './access-tokens/UserPatSwitch';
import { AdminUsersNotice } from './AdminUsersNotice';
import type { AdminUsersNoticeValue } from './AdminUsersNotice';
import { CreateUserModal } from './CreateUserModal';
import { RenameUserEmailModal } from './RenameUserEmailModal';
import {
  ClearBindingButton,
  DisableToggleButton,
  DisableUserDialog,
  RenameEmailButton,
  UserStatusCell,
  isUserDisabled,
  useUserAccountMutations,
} from './AdminUserAccountActions';
import { ResetPasswordLinkModal } from './ResetPasswordLinkModal';
import {
  SendPasswordLinkButton,
  usePasswordLinkSender,
} from './SendPasswordLinkButton';

/**
 * Strict-managed "Password" column chip: whether the account has a password
 * yet. "Imported" = a placeholder a repository import created, not an account.
 */
function PasswordSetChip({ user }: { user: AdminUser }) {
  if (user.passwordSet) return <Badge variant="secondary">Set</Badge>;
  if (user.imported) return <Badge variant="outline">Imported</Badge>;
  return <Badge variant="warning">Not set</Badge>;
}

function RoleActionCell({
  row,
  currentUserId,
  onToggle,
  isPending,
}: {
  row: Row<AdminUser>;
  currentUserId: number;
  onToggle: (user: AdminUser) => void;
  isPending: boolean;
}) {
  const user = row.original;
  const isSelf = user.id === currentUserId;
  const label = user.role === 'user' ? 'Make Admin' : 'Revoke Admin';

  if (isSelf) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span>
            <Button variant="outline" size="sm" disabled>
              {label}
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>Cannot revoke your own admin role</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={isPending}
      onClick={() => onToggle(user)}
    >
      {label}
    </Button>
  );
}

/**
 * Admin hard-delete action. Self-deletion is rejected by the server
 * (it would leave a live session bound to a deleted user), so the caller's own
 * row shows the same disabled-with-tooltip treatment as RoleActionCell.
 */
function DeleteActionCell({
  row,
  currentUserId,
  onDelete,
  isPending,
}: {
  row: Row<AdminUser>;
  currentUserId: number;
  onDelete: (user: AdminUser) => void;
  isPending: boolean;
}) {
  const user = row.original;
  const isSelf = user.id === currentUserId;

  if (isSelf) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span>
            <Button variant="destructive" size="sm" disabled>
              Delete
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>
          Cannot delete your own account here — use the account menu
        </TooltipContent>
      </Tooltip>
    );
  }

  return (
    <Button
      variant="destructive"
      size="sm"
      disabled={isPending}
      onClick={() => onDelete(user)}
    >
      Delete
    </Button>
  );
}

export function AdminUsersTab() {
  const [filterText, setFilterText] = useState('');
  const debouncedFilter = useDebounce(filterText, 300);
  const [confirmUser, setConfirmUser] = useState<AdminUser | null>(null);
  const [resetLink, setResetLink] = useState<{
    email: string;
    resetUrl: string;
  } | null>(null);
  const [renameUser, setRenameUser] = useState<AdminUser | null>(null);
  const [deleteUser, setDeleteUser] = useState<AdminUser | null>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [notice, setNotice] = useState<AdminUsersNoticeValue | null>(null);
  const [disableUser, setDisableUser] = useState<AdminUser | null>(null);
  const [showDisabled, setShowDisabled] = useState(false);
  const account = useUserAccountMutations(setNotice);
  const { user: currentUser } = useAuth();
  const { data: authConfig } = useAuthConfig();
  // Strict-managed: only admins create accounts and every password is set via an
  // emailed link, so the copyable reset link is replaced by "Resend link".
  const isStrictManaged = authConfig?.mode === 'strict-managed';
  const linkSender = usePasswordLinkSender(setNotice);
  const queryClient = useQueryClient();

  const {
    data: users,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ['admin-users'],
    queryFn: fetchAdminUsers,
  });

  const roleMutation = useMutation({
    mutationFn: (user: AdminUser) =>
      updateAdminUserRole(user.id, user.role === 'user' ? 'admin' : 'user'),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (user: AdminUser) => adminDeleteUser(user.id, user.email),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
  });

  const resetLinkMutation = useMutation({
    mutationFn: (user: AdminUser) => adminGenerateResetLink(user.id),
    onSuccess: ({ resetUrl }, user) => {
      setResetLink({ email: user.email, resetUrl });
    },
  });

  // Names come only from an identity provider (cognito-oauth). Other modes keep today's columns,
  // unless rows still carry a name from an earlier cognito-oauth period.
  const showNameColumn =
    authConfig?.mode === 'cognito-oauth' ||
    (users ?? []).some((u) => u.display_name != null && u.display_name !== '');

  const columns: ColumnDef<AdminUser, unknown>[] = [
    {
      id: 'email',
      accessorKey: 'email',
      header: 'Email',
      enableGlobalFilter: true,
    },
    ...(showNameColumn
      ? [
          {
            id: 'displayName',
            header: 'Name',
            accessorFn: (r) => r.display_name ?? '',
            enableGlobalFilter: true,
          } satisfies ColumnDef<AdminUser, unknown>,
        ]
      : []),
    {
      id: 'role',
      accessorKey: 'role',
      header: 'Role',
      enableGlobalFilter: false,
    },
    ...(isStrictManaged
      ? [
          {
            id: 'passwordSet',
            accessorKey: 'passwordSet',
            header: 'Password',
            enableGlobalFilter: false,
            cell: ({ row }) => <PasswordSetChip user={row.original} />,
          } satisfies ColumnDef<AdminUser, unknown>,
        ]
      : []),
    {
      id: 'status',
      header: 'Status',
      accessorFn: (r) => (isUserDisabled(r) ? 'disabled' : 'active'),
      enableGlobalFilter: false,
      cell: ({ row }) => <UserStatusCell user={row.original} />,
    },
    {
      id: 'createdAt',
      accessorKey: 'createdAt',
      header: 'Created',
      enableGlobalFilter: false,
      cell: ({ getValue }) => <DateTime value={getValue() as string | null} />,
    },
    {
      id: 'teamCount',
      accessorKey: 'teamCount',
      header: 'Teams',
      enableGlobalFilter: false,
    },
    {
      id: 'lastActivity',
      header: 'Last Activity',
      accessorFn: (r) => r.lastActivity ?? null,
      enableGlobalFilter: false,
      cell: ({ getValue }) => <DateTime value={getValue() as string | null} />,
    },
    {
      id: 'patAllowed',
      accessorKey: 'patAllowed',
      header: 'PATs allowed',
      enableGlobalFilter: false,
      cell: ({ row }) => (
        <UserPatSwitch
          user={row.original}
          onError={(text) => setNotice({ tone: 'warning', text })}
        />
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      enableSorting: false,
      enableGlobalFilter: false,
      cell: ({ row }) => (
        <div className="flex flex-wrap items-center gap-2">
          <RoleActionCell
            row={row}
            currentUserId={currentUser?.id ?? -1}
            onToggle={(user) => setConfirmUser(user)}
            isPending={roleMutation.isPending}
          />
          {isStrictManaged ? (
            !row.original.passwordSet &&
            !row.original.imported && (
              <SendPasswordLinkButton
                cooldownUntil={linkSender.cooldownUntil(row.original)}
                isSending={linkSender.isSending(row.original.id)}
                onClick={() => void linkSender.send(row.original)}
              />
            )
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={resetLinkMutation.isPending}
              onClick={() => resetLinkMutation.mutate(row.original)}
            >
              Reset Password
            </Button>
          )}
          <RenameEmailButton
            user={row.original}
            isSelf={row.original.id === currentUser?.id}
            authMode={authConfig?.mode}
            onRename={setRenameUser}
          />
          <DisableToggleButton
            user={row.original}
            isSelf={row.original.id === currentUser?.id}
            isPending={account.isPending}
            onDisable={setDisableUser}
            onEnable={(user) => account.enable.mutate(user)}
          />
          <ClearBindingButton
            user={row.original}
            isPending={account.isPending}
            onClear={(user) => account.clearBinding.mutate(user)}
          />
          <DeleteActionCell
            row={row}
            currentUserId={currentUser?.id ?? -1}
            onDelete={(user) => setDeleteUser(user)}
            isPending={deleteMutation.isPending}
          />
        </div>
      ),
    },
  ];

  if (isLoading) return <PageState message="Loading…" />;
  if (isError)
    return <PageState message="Failed to load users." variant="error" />;

  const allUsers = users ?? [];
  const disabledCount = allUsers.filter(isUserDisabled).length;
  const shownUsers = showDisabled
    ? allUsers
    : allUsers.filter((u) => !isUserDisabled(u));

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-center gap-3">
        <input
          className="w-64 border border-border rounded px-3 py-1.5 text-sm bg-background focus:outline-none focus:ring-1 focus:ring-ring"
          placeholder="Filter by email…"
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
        />
        <label className="flex cursor-pointer select-none items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            data-testid="admin-users-show-disabled"
            checked={showDisabled}
            onChange={(e) => setShowDisabled(e.target.checked)}
            className="h-3.5 w-3.5 cursor-pointer accent-primary"
          />
          Show disabled users ({disabledCount})
        </label>
        {isStrictManaged && (
          <Button size="sm" onClick={() => setIsCreateOpen(true)}>
            + Create user
          </Button>
        )}
      </div>
      {notice && (
        <AdminUsersNotice notice={notice} onDismiss={() => setNotice(null)} />
      )}
      <AdminDataTable
        columns={columns}
        data={shownUsers}
        globalFilter={debouncedFilter}
      />
      <DisableUserDialog
        user={disableUser}
        authMode={authConfig?.mode}
        onConfirm={(user) => {
          account.disable.mutate(user);
          setDisableUser(null);
        }}
        onCancel={() => setDisableUser(null)}
      />
      <ConfirmDialog
        open={confirmUser !== null}
        header={
          confirmUser?.role === 'user'
            ? 'Grant admin role?'
            : 'Revoke admin role?'
        }
        message={
          confirmUser?.role === 'user'
            ? `Grant admin access to ${confirmUser.email}?`
            : `Revoke admin access from ${confirmUser?.email}? They will lose all admin privileges.`
        }
        confirmLabel={
          confirmUser?.role === 'user' ? 'Make Admin' : 'Revoke Admin'
        }
        destructive={confirmUser?.role === 'admin'}
        onConfirm={() => {
          if (confirmUser) roleMutation.mutate(confirmUser);
          setConfirmUser(null);
        }}
        onCancel={() => setConfirmUser(null)}
      />
      {/* Admin variant of the delete confirmation: the operator must type the
          TARGET's email exactly (the self-service dialog uses the word
          "delete"), and the email stays visible in the message. */}
      <ConfirmDialog
        open={deleteUser !== null}
        header="Delete this user's account?"
        message={
          deleteUser
            ? `Permanently deletes ${deleteUser.email} — their profile, credentials, and any personal repositories they own (with all their sessions), plus all of their sessions and logs. This cannot be undone.`
            : ''
        }
        confirmLabel="Delete"
        destructive
        requiresTyping={deleteUser?.email ?? ''}
        onConfirm={() => {
          if (deleteUser) deleteMutation.mutate(deleteUser);
          setDeleteUser(null);
        }}
        onCancel={() => setDeleteUser(null)}
      />
      {resetLink && (
        <ResetPasswordLinkModal
          email={resetLink.email}
          resetUrl={resetLink.resetUrl}
          onClose={() => setResetLink(null)}
        />
      )}
      {isCreateOpen && (
        <CreateUserModal
          onClose={() => setIsCreateOpen(false)}
          onCreated={(result) =>
            setNotice(
              result.email_delivery === 'sent'
                ? {
                    tone: 'success',
                    text: `Set-password link sent to ${result.email}`,
                  }
                : {
                    tone: 'warning',
                    text: 'Account created, but the link was not sent — use Resend link',
                  },
            )
          }
        />
      )}
      {renameUser && (
        <RenameUserEmailModal
          user={renameUser}
          onClose={() => setRenameUser(null)}
          onRenamed={(email) =>
            setNotice({
              tone: 'success',
              text: isStrictManaged
                ? `Email changed to ${email}. Send a new link with «Resend link» so the person can set a password.`
                : `Email changed to ${email}.`,
            })
          }
        />
      )}
    </div>
  );
}
