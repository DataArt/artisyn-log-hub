# Team roles and access modes

A team shares the sessions of its repositories between its members. Two settings decide who sees
what: the team's **access mode** and each member's **role**. This page is the one place that
describes both; other pages link here. For a single repository the team can also be shown
[only a part of the sessions](#show-a-team-only-some-sessions-of-a-repository).

## The four roles

Every member of a team has one of these roles. The owner and managers set them on the team's
**Members** tab.

| Role | What it grants |
|---|---|
| **Owner** | Everything: every member's sessions and prompts, analytics and reports, all team management, deleting the team and transferring ownership. A team has exactly one owner. |
| **Manager** (co-owner) | Everything the owner can do — sessions with prompts, analytics, reports, Spend and budgets, session export, invitations, roles, team settings, secret patterns and the secret audit's per-person table — except acting on the owner (see below). |
| **ADLC trainer** (session reader) | Reads every member's sessions and prompts, including raw logs. No analytics or reports, and cannot manage the team. |
| **Member** | Their own sessions. In a `restricted` team, nothing of other members; in a `transparent` team, everything other members share. No team management. |

The manager and ADLC trainer flags stack: a member can be both, and then has the manager's rights.
A member can also be allowed to **invite** (the **Can invite** column) without any other role.

### What only the owner can do

A manager cannot:

- remove the owner from the team, demote the owner or change the owner's flags (the owner's row
  is read-only to managers);
- transfer ownership of the team;
- delete the team.

The owner cannot leave or remove themselves while they own the team: transfer ownership to another
member first.

### What a manager can do

A manager can, like the owner:

- invite people, cancel any pending invitation of the team and see the team's pending invitations;
- remove members, and grant or take away the manager, ADLC trainer and **Can invite** flags of any
  member except the owner — other managers included;
- add, unlink and remove team repositories, and set their
  [session rules](#show-a-team-only-some-sessions-of-a-repository); rename the team; change its access
  mode;
- change the team's repository settings, monitored tools, session attribution, secret patterns,
  budgets and retention;
- export the team's sessions, and import sessions into the team;
- see when each member accepted the team's disclosure;
- see the secret audit's per-person counts on the team's **Secrets** tab, in both access modes.

Management rights do not depend on the access mode: a manager of a `transparent` team manages it
the same way.

## The two access modes

| | `restricted` (default) | `transparent` |
|---|---|---|
| Owner and managers | every member's sessions with prompts, analytics, reports | every member's sessions with prompts, analytics, reports |
| ADLC trainers | every member's sessions with prompts; no analytics or reports | as every member |
| Members | their own sessions only; no analytics or reports | every member's sessions with prompts, analytics, reports |
| Secret audit (team **Secrets** tab) | per-person counts for owner and managers; others see a note | counts for every member; per-person counts for owner and managers |

A new team starts as `restricted`. A team can switch from `transparent` to `restricted` at any
time. It cannot switch to `transparent` while it has members besides the owner: they joined under
the restricted promise.

In both modes:

- your own sessions stay visible to you;
- in a `restricted` team, a member's sessions become visible to the owner, managers and ADLC
  trainers only after the member has accepted the team's disclosure, which names who can read
  their prompts;
- nobody but you sees the details of your secret findings (masks, file paths, commands, session
  links);
- the application's administrator role grants no access to team sessions — an administrator sees
  them only through a role they hold in the team.

## Show a team only some sessions of a repository

By default a team sees all sessions its members record in a linked repository. The team owner and managers
can limit that by session tags, for example to the runs with `env=stand`. The rules hide the other sessions
in every view of the team, for the owner and managers too, and never show more than the access mode and the
role allow. How to write them, with examples: [Show a team only some sessions](session-rules.md).

See also: [Data collection notice](data-collection-notice.md), [Secret audit](secret-audit.md),
[Budgets](budgets.md) and [Working with the session list](session-list.md#team-repositories).
