# Show a team only some sessions

By default a team sees all sessions its members record in a linked repository. **Session rules** limit
that by [session tags](otel-tab.md#tagging-sessions). For example, a team works with the runs on a test
stand, and the everyday work of the same people in the same repository should stay out of its numbers.

The team owner and managers set the rules on the team's **Repositories** tab: **Edit rules** in the
row of the repository. Every member sees the policy and the rules there, in the column **Visible
sessions**.

## Policy and rules

Choose the **default policy** first, then add the exceptions:

| Default policy | What the team sees | A rule |
|---|---|---|
| **Allow all** (the default) | every session, except those a rule matches | hides the sessions it matches |
| **Deny all** | no session, except those a rule matches | shows the sessions it matches |

- A session is an exception when **any** of the rules matches it.
- **Sessions without tags follow the default policy**: the team sees them under **Allow all** and does not
  see them under **Deny all**. The exception is a rule that asks for a missing tag, such as
  `not env=dev`: it also matches a session without tags.
- A new session gets its tags with its first telemetry. Until then it counts as untagged.

A rule is a condition on tags. You build it from rows; the text below shows the same rule:

| Rule | Matches a session that |
|---|---|
| `env=stand` | has the tag `env` with the value `stand` |
| `env=*` | has the tag `env` with any value: in effect `exists(env)` |
| `not env=*` | has no tag `env`: in effect `not exists(env)` |
| `env=stand and not team.name=payments` | runs on the stand and is not tagged with the team `payments` |
| `env=stand and (feature=checkout or feature=search)` | runs on the stand and has one of the two features |

- **`*` means that the tag is there, with any value: in effect `exists(tag_name)`.** It is not a mask:
  `ticket=ABC-*` is an error. `ticket="*"` in quotes looks for the value `*` itself. A tag with an empty value is not stored.
- `not env=prod` also matches a session that has no tag `env`. To leave those out, write
  `env=* and not env=prod`.
- `not` binds first, then `and`, then `or`. Parentheses change that.
- A value with a space or another special character goes in double quotes: `experiment="a/b test"`.
- Keys and values are compared exactly, upper and lower case included. A session with several values of one
  key matches when one of them fits.
- The editor suggests the tags already seen in the repository. You can also type your own, for example
  before the first session with a new tag. It warns you about a tag that Log Hub never stores.
- Below the rules you see how many sessions of the last 30 days the team would see, and how many of them
  are untagged. Check this number before you save.

Only tags from `OTEL_RESOURCE_ATTRIBUTES` count. A session keeps at most 500 tag pairs; **a tag over
that limit is not stored, so no rule can match it**.

## Examples

All of them are for the policy **Deny all**, where a rule shows the sessions it matches.

| Rule | The team sees |
|---|---|
| `selected-session=true` | only the sessions somebody marked for it |
| `team.name=payments` | its own sessions in a shared repository |
| `env=stand or env=qa` | everything from the test stands |
| `team.name=payments and not env=dev` | its own sessions without local development |
| `ticket=*` | the sessions with any ticket |
| `feature=checkout and (env=qa or env=uat)` | one feature in acceptance |
| `experiment="a/b test"` | one experiment |
| `load-test=* and not load-test=smoke` | load tests without the smoke runs |
| `priority=high or priority=critical` | only the important work |
| `env=prod and (region=us or region=eu) and not (owner=bot or draft=true)` | production of two regions, without bots and drafts |

The tags are set in `OTEL_RESOURCE_ATTRIBUTES`: see [Tagging sessions](otel-tab.md#tagging-sessions).

## After you save

Log Hub checks the existing sessions against the new rules in the background, and the row says **Applying
rules…**. During that time the team sees only the sessions that are already checked, so **its view
starts empty and fills up**, and its totals and spend are lower for a while. No session is shown by
mistake in between. If the check fails, the row says **Applying rules failed, retrying**; Log Hub tries
again by itself, and the sessions that are not checked stay hidden.

If you delete all rules, the default policy applies at once.

## What the rules change

- Hidden sessions are missing in **every** view of the team: the session list, analytics, reports, OTEL,
  Live, Tools/MCP, Spend and budgets, the team's secret audit and exports. This is the same for everyone,
  the team owner and managers included.
- Your own sessions always stay in your personal view of the repository. In **Live**, a session that none
  of your teams shows is under **No team**.
- The rules belong to one team and one repository. Another team with the same repository has its own.
- Rules only hide sessions; they never show more than the [access mode and the role](team-roles.md) allow.
- When the team owner or a manager opens a session in the team, the **Team rule** tile of its **Summary** tab
  shows the rule that lets the session in, for example `env=stand`, and how many of the rules match. A click
  on it lists all rules with their result, the conditions that hold, and the tags of the session. To look
  at a hidden session, its owner opens it in the personal view.

If a server update finds that two linked addresses of a team are the same repository, it joins them.
When both had different rules, the joined repository is set to **Deny all** without rules, so that nothing
is shown by mistake. Set the rules again in that case.

See also: [Team roles and access modes](team-roles.md) and [Tagging sessions](otel-tab.md#tagging-sessions).
