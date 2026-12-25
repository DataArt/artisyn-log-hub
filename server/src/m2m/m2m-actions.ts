import { SetMetadata } from '@nestjs/common';

export interface M2mActionInfo {
  /** Stable id, stored in `m2m_log.action`. */
  id: string;
  /** Heading the admin page shows the action under. */
  group: string;
  label: string;
}

/**
 * Everything the M2M token can do: the ids for `@M2mAction`, the actions of the log and the list on
 * the admin page. An action that exists at several levels (team, team repository, a user's
 * repository) is one entry; the target of the log record names the level. Never rename or reuse an
 * id: old log records keep it.
 */
export const M2M_ACTIONS = [
  { id: 'team.list', group: 'Teams', label: 'List teams' },
  { id: 'team.read', group: 'Teams', label: 'Read team' },
  { id: 'team.create', group: 'Teams', label: 'Create team' },
  {
    id: 'team.update',
    group: 'Teams',
    label: 'Rename team, change access mode',
  },
  {
    id: 'team.transfer-ownership',
    group: 'Teams',
    label: 'Transfer team ownership',
  },
  { id: 'team.delete', group: 'Teams', label: 'Delete team' },

  { id: 'user.list', group: 'Users', label: 'List users, find by email' },
  { id: 'user.read', group: 'Users', label: 'Read user' },
  { id: 'user.create', group: 'Users', label: 'Create user' },
  { id: 'user.disable', group: 'Users', label: 'Disable user' },
  { id: 'user.enable', group: 'Users', label: 'Enable user' },

  {
    id: 'api-key.list',
    group: 'API keys',
    label: 'List API keys (never the values)',
  },
  { id: 'api-key.issue', group: 'API keys', label: 'Issue API key' },
  { id: 'api-key.rotate', group: 'API keys', label: 'Rotate API key' },
  { id: 'api-key.revoke', group: 'API keys', label: 'Revoke API key' },

  { id: 'member.list', group: 'Members', label: 'List members' },
  { id: 'member.add', group: 'Members', label: 'Add member' },
  {
    id: 'member.update',
    group: 'Members',
    label: 'Change member flags, pass the disclosure acknowledgement',
  },
  { id: 'member.remove', group: 'Members', label: 'Remove member' },

  {
    id: 'repository.list',
    group: 'Repositories',
    label: 'List repositories of a team or a user',
  },
  {
    id: 'repository.link',
    group: 'Repositories',
    label: 'Link repository to a team',
  },
  {
    id: 'repository.unlink',
    group: 'Repositories',
    label: 'Unlink repository from a team',
  },
  {
    id: 'repository.add',
    group: 'Repositories',
    label: 'Add repository to a user',
  },

  {
    id: 'repository-settings.read',
    group: 'Settings',
    label: 'Read repository settings',
  },
  {
    id: 'repository-settings.update',
    group: 'Settings',
    label: 'Change repository settings',
  },
  {
    id: 'session-rules.read',
    group: 'Settings',
    label: 'Read session rules',
  },
  {
    id: 'session-rules.update',
    group: 'Settings',
    label: 'Change session rules',
  },
  {
    id: 'tool-monitoring.read',
    group: 'Settings',
    label: 'Read tool monitoring',
  },
  {
    id: 'tool-monitoring.update',
    group: 'Settings',
    label: 'Change tool monitoring',
  },
  { id: 'budget.list', group: 'Settings', label: 'List budgets' },
  { id: 'budget.create', group: 'Settings', label: 'Create budget' },
  { id: 'budget.update', group: 'Settings', label: 'Change budget' },
  { id: 'budget.delete', group: 'Settings', label: 'Delete budget' },
  {
    id: 'secret-pattern.list',
    group: 'Settings',
    label: 'List secret patterns',
  },
  {
    id: 'secret-pattern.create',
    group: 'Settings',
    label: 'Create secret pattern',
  },
  {
    id: 'secret-pattern.update',
    group: 'Settings',
    label: 'Change secret pattern',
  },
  {
    id: 'secret-pattern.delete',
    group: 'Settings',
    label: 'Delete secret pattern',
  },
  { id: 'secret-files.read', group: 'Settings', label: 'Read secret files' },
  {
    id: 'secret-files.update',
    group: 'Settings',
    label: 'Change secret files',
  },
  { id: 'secret-files.reset', group: 'Settings', label: 'Reset secret files' },
  {
    id: 'secret-visibility.update',
    group: 'Settings',
    label: 'Mark repository as public or not',
  },

  {
    id: 'status.read',
    group: 'Status',
    label: 'Check the token, read server version and auth mode',
  },
] as const satisfies readonly M2mActionInfo[];

export type M2mActionId = (typeof M2M_ACTIONS)[number]['id'];

export const M2M_ACTION_METADATA = 'm2m:action';

/** Required on every M2M handler: names its action, for the record of a failed call. */
export const M2mAction = (id: M2mActionId) =>
  SetMetadata(M2M_ACTION_METADATA, id);
