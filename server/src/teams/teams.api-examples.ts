// Example answers of the team routes for the API reference (`example` of `@PatReadable`).
// All data is invented. Constants only: the generator reads them without running the code.

const OWN_TEAM = {
  id: 3,
  name: 'Shop',
  ownerId: 21,
  createdAt: '2026-09-14T10:00:00.000Z',
  accessMode: 'restricted',
  myIsManager: false,
  myIsAdlcTrainer: false,
};

export const TEAMS_EXAMPLE = [{ ...OWN_TEAM, isMember: true }];

export const TEAM_EXAMPLE = OWN_TEAM;

export const PENDING_DISCLOSURES_EXAMPLE = [
  {
    teamId: 5,
    teamName: 'Warehouse',
    accessMode: 'transparent',
    hasTrainer: false,
  },
];

export const TEAM_MEMBERS_EXAMPLE = [
  {
    userId: 21,
    canInvite: true,
    isManager: false,
    isAdlcTrainer: false,
    joinedAt: '2026-09-14T10:00:00.000Z',
    email: 'alex@example.com',
    disclosureAcknowledgedAt: '2026-09-14T10:00:00.000Z',
    isOwner: true,
  },
  {
    userId: 24,
    canInvite: false,
    isManager: false,
    isAdlcTrainer: true,
    joinedAt: '2026-09-20T08:30:00.000Z',
    email: 'sam@example.com',
    disclosureAcknowledgedAt: null,
    isOwner: false,
  },
];

export const TEAM_REPOSITORIES_EXAMPLE = [
  {
    id: 11,
    teamId: 3,
    repoUrl: 'https://github.com/example/shop',
    addedAt: '2026-09-15T12:00:00.000Z',
    repositoryId: 7,
    sessionCount: 128,
    recomputePending: false,
    sessionRules: {
      defaultPolicy: 'deny',
      rules: [{ id: 5, expression: 'env=dev and not variant=*' }],
      status: 'applied',
    },
  },
];

const PENDING_INVITATION = {
  id: 40,
  teamId: 3,
  teamName: 'Shop',
  accessMode: 'restricted',
  hasTrainer: true,
  inviterId: 21,
  inviteeId: 30,
  inviteeEmail: 'kim@example.com',
  status: 'pending',
  createdAt: '2026-11-09T13:05:00.000Z',
};

export const TEAM_INVITATIONS_EXAMPLE = [PENDING_INVITATION];

export const INVITATIONS_EXAMPLE = [PENDING_INVITATION];
