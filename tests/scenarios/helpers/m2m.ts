/**
 * m2m.ts — calls to the M2M API (`/api/m2m/v1`) the way a platform's server makes them
 * (m2m/README.md, "Set up a user from nothing"). Stands that run.mjs starts accept STAND_M2M_TOKEN.
 */
import { expect } from '@playwright/test';

export const M2M_BASE_PATH = '/api/m2m/v1';
export const M2M_TOKEN_HEADER = 'X-LogHub-M2M-Token';

type Json = Record<string, unknown>;

export interface M2mAnswer {
  status: number;
  /** The JSON body; `{}` for an answer without one (204). */
  body: Json;
}

export type M2mUser = Json & { id: number; email: string };

export interface M2mClient {
  call(method: string, path: string, body?: unknown): Promise<M2mAnswer>;
  /** Like `call`, for an answer the scenario expects; returns the body. */
  expectCall(status: number, method: string, path: string, body?: unknown): Promise<Json>;
  /** Expects `status` with the stable error code `error`; returns the body. */
  expectError(status: number, error: string, method: string, path: string, body?: unknown): Promise<Json>;
}

/** `token` null sends no token header. */
export function m2mClient(baseUrl: string, token: string | null): M2mClient {
  const call: M2mClient['call'] = async (method, path, body) => {
    const headers: Record<string, string> = {};
    if (token !== null) headers[M2M_TOKEN_HEADER] = token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${baseUrl}${M2M_BASE_PATH}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    const parsed: Json = text === '' ? {} : JSON.parse(text);
    return { status: response.status, body: parsed };
  };
  const expectCall: M2mClient['expectCall'] = async (status, method, path, body) => {
    const answer = await call(method, path, body);
    expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body)}`).toBe(status);
    return answer.body;
  };
  return {
    call,
    expectCall,
    async expectError(status, error, method, path, body) {
      const answer = await expectCall(status, method, path, body);
      expect(answer.error, `${method} ${path}`).toBe(error);
      return answer;
    },
  };
}

/** `createOrGet` of the document: the created object, or the one that is already there. */
export async function createOrGet(client: M2mClient, path: string, body: unknown): Promise<Json> {
  const answer = await client.call('POST', path, body);
  if (answer.status === 200 || answer.status === 201) return answer.body;
  const { existing } = answer.body;
  if (typeof existing === 'object' && existing !== null) return { ...existing };
  throw new Error(`${path}: ${answer.status} ${String(answer.body.error)}: ${String(answer.body.message)}`);
}

/** `POST /users`; the created user. */
export async function createM2mUser(client: M2mClient, body: Json): Promise<M2mUser> {
  const user = await client.expectCall(201, 'POST', '/users', body);
  return { ...user, id: idOf(user), email: String(user.email) };
}

/** The numeric `id` of an answer. */
export function idOf(body: Json): number {
  if (typeof body.id !== 'number') throw new Error(`the answer has no numeric id: ${JSON.stringify(body)}`);
  return body.id;
}

/** The value of an issued or rotated API key. */
export function keyOf(body: Json): string {
  if (typeof body.key !== 'string') throw new Error('the answer has no key');
  return body.key;
}
