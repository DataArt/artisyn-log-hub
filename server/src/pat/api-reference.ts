import type { PatReadableTag } from './pat-readable.decorator';
import { REFUSAL_MESSAGES } from './pat.middleware';

/**
 * The texts of the API reference that belong to no single route. Read by `scripts/openapi/`, not
 * used at run time, so every value must be a constant.
 */

/**
 * `version` is `<major>.<minor>`. The major number is the `/api/v1/` of the paths; an added route
 * or field raises the minor one.
 */
export const API_INFO = {
  title: 'Log Hub API',
  version: '1.0',
  description: `Read-only access to the data of this Log Hub server: repositories, Claude Code sessions and their logs, cost and usage reports, budgets, OpenTelemetry data and secret audits.

## Authentication

Send a personal access token with every request:

\`\`\`
Authorization: Bearer lhp_...
\`\`\`

Create a token in the Log Hub UI: API Keys, tab Access Tokens. It works only while an admin has turned access tokens on for the server and allowed them for you.

A request with a token acts as the user who created it and sees what that user sees in the UI, no more. The admin role gives no access to other people's sessions.

## Refusals

Errors have a JSON body with \`statusCode\`, \`message\` and, where a program can act on it, a stable code in \`error\`. Check the code, not the message.

- 401: the token is not accepted.
- 403: the token is fine, but the request is not allowed. Tokens can only read, and only the routes listed here.
- 429: too many requests; wait the number of seconds in the \`Retry-After\` header.
- 404: also the answer for data that exists but that you may not see.

## Compatibility

The version of this API is 1, as in the path \`/api/v1/\`. Within it, a documented route or field is not removed or changed incompatibly. New routes, parameters and fields can be added; each addition raises the second number of the document's version. Write clients that ignore fields they do not know.

## Data

Times are ISO 8601 in UTC unless a field says otherwise. The server deletes old sessions; \`GET /api/v1/sessions/retention-days\` tells how long it keeps them.`,
};

export const API_AUTHENTICATION =
  'Personal access token, created in the Log Hub UI: API Keys, tab Access Tokens. It starts with `lhp_`.';

/** The groups of routes, in the order of the reference. */
export const API_TAGS: Record<PatReadableTag, string> = {
  Account: 'The user the token belongs to.',
  Repositories:
    'Repositories with recorded sessions, their settings, and the tags and attributes of their sessions.',
  Sessions: 'Claude Code sessions, their logs and the details of one session.',
  Analytics: 'Figures of a repository over time.',
  Reports: 'Reports on a repository for a period.',
  Budgets: 'Budgets of repositories and teams, and the spend behind them.',
  OpenTelemetry:
    'Calls and costs that Claude Code reported through OpenTelemetry, and the live view of running sessions.',
  'Tool monitoring': 'Calls of MCP servers and monitored command-line tools.',
  'Secret audit': 'Secrets found in session logs. Values are always masked.',
  Teams: 'Teams, their members, repositories and invitations.',
  Export:
    'Exports of the sessions of a repository. An export is started in the Log Hub UI.',
  'Reference data': 'Model prices and versions of AI tools.',
};

interface ApiRefusal {
  description: string;
  /** What each code in `error` means. */
  codes: Record<string, string>;
  /** `message` of the answer when it is not the meaning of the code. */
  message?: string;
  /** Description of the `Retry-After` header, when the answer has one. */
  retryAfter?: string;
}

/** The answers every route can give because of the token, by HTTP status. */
export const API_REFUSALS: Record<string, ApiRefusal> = {
  401: {
    description:
      'The token is not accepted. An answer without a code means that the request had no token.',
    codes: REFUSAL_MESSAGES,
  },
  403: {
    description:
      'The request is not allowed. An answer without one of these codes means that your role does not allow you to see this data.',
    codes: {
      pat_read_only: 'A personal access token can only read',
      pat_route_not_allowed:
        'This route is not available to personal access tokens',
    },
  },
  429: {
    description: 'Too many requests.',
    codes: {
      pat_throttled:
        'Too many requests with invalid tokens came from this address',
      pat_too_many_requests:
        'The server is answering too many requests with personal access tokens at the same time',
    },
    message: 'Too Many Requests',
    retryAfter: 'Seconds to wait before the next request.',
  },
};

export const API_OTHER_ERRORS =
  'Any other error, for example 400 for an invalid parameter or 404 for data that does not exist or that you may not see.';

/** The error body of `HttpExceptionFilter`. */
export const API_ERROR_SCHEMA = {
  type: 'object',
  description: 'Body of every error answer.',
  required: ['statusCode', 'message'],
  properties: {
    statusCode: { type: 'integer', description: 'The HTTP status.' },
    message: {
      type: 'string',
      description: 'What went wrong, for a person. The text can change.',
    },
    error: {
      type: 'string',
      description:
        'Stable code of the reason. Missing when there is none; some answers have the name of the HTTP status here instead.',
    },
  },
};
