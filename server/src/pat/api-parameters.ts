import type { PatReadableQueryParameter } from './pat-readable.decorator';

/**
 * Descriptions of the path and query parameters by name, for the API reference. Most names mean the
 * same on every route; a handler where one differs overrides it with a `@param` in its JSDoc or
 * with `query` of `@PatReadable`. Read by `scripts/openapi/`, not used at run time.
 */
export const API_PARAMETERS: Record<string, string> = {
  asOf: 'Date as `YYYY-MM-DD`: returns the prices in force on that day. Without it: the prices of today.',
  attr:
    'Keeps the sessions whose attributes match, as `<key>:<operator>:<value>`. Attributes are values that Log Hub assigns to a session by the rules of a team: the one in `teamId`, else your team that has the repository (of several, the one with the lowest id). ' +
    'Operators: `eq` (text), `any` (a list contains the value), `is` (`true` or `false`), `gte` and `lte` (number), and two without a value: `<key>:isnull` (evaluated, but not determined) and `<key>:unattributed` (the session has no attributes at all, whatever the key). ' +
    'Can be repeated: filters on one key are combined with OR, on different keys with AND; `unattributed` is always combined with AND. An unknown key, or an operator that does not fit the type of the attribute, is a 400.',
  before:
    'For the next page: the `nextBefore` of the previous answer. Returns entries older than that id. Without it: the newest ones.',
  branch:
    'Keeps the sessions of one git branch, by exact name. An empty value keeps the sessions without a branch. Without the parameter: all branches.',
  branches:
    'Keeps the sessions of these git branches: exact names, separated by commas. `no branch` stands for sessions without one. ' +
    'Percent-encode a comma or a percent sign inside a name once more than the URL needs: `a,b` is `a%252Cb`. Without the parameter: all branches.',
  bucket:
    'Length of one time bucket: `hour`, `day` or `week`. Without it, it follows from the period: `hour` up to 3 days, `day` up to 60 days, else `week`.',
  budgetId:
    'Id of a budget, from the budget list of the same repository or team.',
  bundle:
    'Keeps one knowledge base: its root folder, as in `bundleRoots` of the answer, or the `key` of an entry in `externalBundles`. Without it, or with an unknown value: all of them.',
  callId: 'Id of the tool call, from the list of tool calls.',
  channel:
    'Keeps the calls made one way: `mcp` (tools of MCP servers) or `cli` (monitored command-line tools). Without it: both.',
  effort:
    'Keeps the sessions whose dominant effort level is this one; dominant is the level with the most output tokens, sub-agents included. `none` stands for sessions that reported no level. Can be repeated: any of the values matches.',
  endDate:
    'End of the period, ISO 8601, inclusive. A session belongs to the period in which it started. A date without a time means midnight UTC, so give a time to include that day. Write a time with `Z` or an offset.',
  event:
    'Keeps the events of one type: `created`, `edited`, `deleted`, `threshold_crossed`, `threshold_superseded`, `email_sent`, `email_skipped` or `email_failed`. Without it: all types.',
  filterByUserEmail:
    'Keeps the sessions of one user, by exact email address. Without it: the sessions of every user you may see.',
  from: 'Start of the period, ISO 8601, inclusive. A date without a time means midnight UTC.',
  groupBy:
    'Splits the result into groups: `none` (the default), `branch`, `user`, `attr:<key>` (by the values of a session attribute) or `tag:<key>` (by the values of a session tag). ' +
    'A session with several values of an attribute or tag is counted in each of their groups. Grouping by an attribute or tag that is also filtered is a 400; `branch` and `user` can be combined with `branches` and `users`.',
  hideHookSessions:
    '`true` leaves out the sessions that the Log Hub hook started itself, for example to analyse another session. Any other value, or none, keeps them.',
  jobId:
    'Id of an export job. An export is started in the Log Hub UI by the same user; finished jobs are removed after a while, 30 minutes by default.',
  limit: 'Most entries to return.',
  logType:
    'Which log: `claude` (the Claude Code transcript of the session), `artisyn` (the events recorded by the Log Hub hook) or `claude-subagent` (the transcript of a sub-agent). Use the `logType` of an entry in the list of stored logs.',
  operation:
    'Keeps the calls of one operation, by exact name: for an MCP server the name of its tool, for a command-line tool the first argument that is not an option. At most 256 characters.',
  otelReason:
    'Keeps the sessions without OpenTelemetry data for which the hook reported this reason. `no-status` stands for sessions whose hook reported none, such as those of an older hook. Without it: all sessions, with and without that data.',
  outcome:
    'Keeps the evaluation runs that ended this way: `applied` (the values were stored), `ignored_stale` (values for the same or a later prompt were already stored, so these were dropped) or `failed`. Can be repeated: any of the values matches. Without it: all runs.',
  page: 'Number of the page, from 1. Default: 1.',
  pageSize: 'Entries on one page, 1 to 200. Default: 50.',
  partSessionId:
    'Whose log to read: the `sessionId` of an entry in the list of stored logs, which is the session itself or one of its sub-agents.',
  q: 'Keeps the calls whose input, arguments or captured output contain this text, ignoring case. At most 200 characters.',
  repo: 'Git remote URL, in any of its usual forms, or the absolute path of a repository that has no remote.',
  repoId:
    'Repository id, the `id` in `GET /api/v1/repositories`, or the `repositoryId` in the repositories of a team. A repository has a separate id for every user who recorded sessions in it; without `teamId` it must be one of yours.',
  scope:
    'Which sessions the export would hold: `all`, `dateRange` (needs `from` and `to`) or `sessionIds` (needs `sessionIds`).',
  sessionId:
    'Id that Claude Code gave the session, as `sessionId` in the session list.',
  sessionIds:
    'With `scope=sessionIds`: ids that Claude Code gave the sessions, separated by commas.',
  split:
    '`effort` splits every model into one row per effort level. Without it: one row per model.',
  startDate:
    'Start of the period, ISO 8601, inclusive. A session belongs to the period in which it started. A date without a time means midnight UTC. Write a time with `Z` or an offset.',
  status:
    'Keeps the calls with this result: `ok`, `error`, `killed` or `no_result` (the log holds no result of the call). Without it: all calls.',
  tag:
    'Keeps the sessions that have a tag: `<key>` for any value or `<key>:<value>` for one. ' +
    'Can be repeated: values of one key are combined with OR, different keys with AND.',
  teamId:
    'Team id, from `GET /api/v1/teams`. With it, the route answers for this team: for its members, as far as your role in the team lets you see them. Without it: for you alone.',
  to: 'End of the period, ISO 8601, inclusive. A date without a time means midnight UTC, so give a time to include that day.',
  tool: 'Keeps the calls of one tool, by exact name: the MCP server or the command-line program. At most 256 characters.',
  toolName:
    'Name of the tool. Only `claude-code` is known; another name is a 404.',
  tz: 'IANA time zone, such as `Europe/Berlin`, in which periods start and end. A budget is always computed in its own time zone, whatever is given here.',
  usageId: '`usageId` of the call, from the list of tool calls.',
  userEmail:
    'Keeps the sessions of one user, by exact email address. Without it: the sessions of every user you may see.',
  userId: 'Keeps the sessions of one user, by user id. Without it: all users.',
  users:
    'Keeps the sessions of these users: exact email addresses, separated by commas. Without it: every user you may see.',
};

/** For the routes that answer 400 without a period. */
export const REQUIRED_PERIOD: Record<string, PatReadableQueryParameter> = {
  startDate: { required: true },
  endDate: { required: true },
};
