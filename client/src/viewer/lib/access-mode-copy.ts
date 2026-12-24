/**
 * Every user-facing literal and badge colour the team access-mode feature
 * introduces. Components render from here and the unit
 * tests assert against the same constants, so the copy assertions can
 * never drift from what is actually on screen.
 * `m2m/README.md` quotes the disclosure texts for platforms that show them: change both.
 */
import type { TeamAccessMode } from '../../models/teams';

/**
 * Rendered wherever a `firstPrompt` comes back `null`. In a team-scoped view a
 * null prompt can only mean masking — every listed session passed the
 * `first_prompt IS NOT NULL` root-session discriminator server-side.
 */
export const PROMPT_HIDDEN_LABEL = 'Prompt hidden';

export const RESTRICTED_SESSIONS_NOTICE =
  'Restricted team — you see only your own sessions';

export const ACCESS_MODE_LABEL: Record<TeamAccessMode, string> = {
  restricted: 'Restricted',
  transparent: 'Transparent',
};

/**
 * Follows the `RepositoryHeader.tsx` precedent (a literal colour pair) rather
 * than a `Badge` cva variant — these two modes are not a reusable scale.
 */
export const ACCESS_MODE_BADGE_CLASS: Record<TeamAccessMode, string> = {
  restricted: 'bg-amber-600 text-white',
  transparent: 'bg-blue-600 text-white',
};

export const ACCESS_MODE_TOOLTIP_ANALYTICS =
  'Analytics and reports: owner and managers only';

export const AWAITING_DISCLOSURE_LABEL = 'awaiting disclosure';

export const OWNER_ROLES_NA_LABEL =
  'sees and manages everything — roles not applicable';

/** Second line on the owner's row for a manager: the owner's row is read-only to them. */
export const OWNER_ROW_READONLY_NOTE =
  'only the owner can change or remove this row';

/** One-line explanations under the MANAGER and ADLC TRAINER role columns. */
export const ROLE_COLUMN_HINTS = {
  manager: 'co-owner',
  adlcTrainer: 'session reader',
} as const;

/** Header line under the team name naming the caller's role. */
export const TEAM_ROLE_LINE: Record<'owner' | 'manager', string> = {
  owner: 'you own this team',
  manager: 'you are a manager (co-owner) of this team',
};

/** Shown to a manager beside the disabled Transfer ownership control. */
export const TRANSFER_OWNER_ONLY_NOTE =
  'Only the team owner can transfer ownership.';

export const transparentLockNote = (n: number) =>
  `This team has ${n} member${n === 1 ? '' : 's'} besides the owner. They joined under the restricted privacy promise and it cannot be revoked.`;

export const DISCLOSURE_RESTRICTED_BULLETS = [
  'The team owner can read all of your sessions, including your prompts, and sees your secret-finding counts.',
  'Managers (co-owners) can do everything the owner can: read all of your sessions and prompts, see analytics and your secret-finding counts, and export your sessions.',
  'ADLC trainers (session readers) can read all of your sessions, including your prompts — now and for everything you have already written. They see no analytics and no secret findings.',
  'No other team member sees your sessions at all.',
  'Application administrators get no access through their admin role — only through a role they hold in this team.',
];

export const DISCLOSURE_TRANSPARENT_BULLETS = [
  'Every member of this team can read all of your sessions, including your prompts.',
  'You can read every other member’s sessions and prompts on the same terms.',
  // FR-14a (secret audit): transparent teams only — restricted teams show no per-person counts.
  'Secret findings: the team owner sees per-person counts of secret findings in this team’s repositories, including yours. Nobody but you sees masks, file paths, commands or session links of your findings.',
];

export const DISCLOSURE_ALWAYS_VISIBLE_LINE =
  'Your sessions stay visible to you at all times.';

export const DISCLOSURE_RESTRICTED_CHECKBOX =
  'I have read and understood who can see my prompts in this team';

export const DISCLOSURE_TRANSPARENT_CHECKBOX =
  'I have read and understood this.';

/** The four-row helper table under the member list. */
export const ROLE_HELP_ROWS: [string, string][] = [
  [
    'Team owner',
    'Everything: all members’ sessions and prompts, analytics and reports, team management, ownership transfer.',
  ],
  [
    'Manager (co-owner)',
    'Everything the owner can — sessions with prompts, analytics, reports, export, invites, roles, settings, secret audit — except removing, demoting or replacing the owner.',
  ],
  [
    'ADLC trainer',
    'Session reader: can read all members’ sessions and prompts. No analytics or reports, cannot manage the team.',
  ],
  ['Member', 'Their own sessions only. No analytics or reports.'],
];

/** Heading of the owner-and-managers mode control on the Members tab. */
export const ACCESS_MODE_SECTION_TITLE = 'Team access mode';

export const ACCESS_MODE_SECTION_HINT =
  'Controls what members can see of each other’s work.';

/** The body copy of the two selectable mode cards. */
export const ACCESS_MODE_DESCRIPTION: Record<TeamAccessMode, string> = {
  restricted:
    'Members see only their own sessions. Owner, managers and ADLC trainers read everything; analytics and reports go to owner and managers only.',
  transparent:
    'Every member sees every other member’s sessions, prompts, analytics and reports — today’s behaviour.',
};

/** Shown inside the Transparent card while the members lock applies. */
export const TRANSPARENT_DISABLED_NOTE =
  'Not selectable while the team has members other than the owner.';

/** Heading of the role-explanation helper table under the member list. */
export const ROLE_HELP_TITLE = 'What each role grants in a restricted team';

/** Column headers of the owner-and-managers role checkboxes on the member rows. */
export const ROLE_COLUMN_LABELS = {
  canInvite: 'CAN INVITE',
  manager: 'MANAGER',
  adlcTrainer: 'ADLC TRAINER',
} as const;
