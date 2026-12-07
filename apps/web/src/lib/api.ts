// The API client. Every response is checked against its wire schema.
import { ErrorBody, ItemConflict, ItemVersionResponse, ItemsResponse, type PushResult, type SyncTransport } from '@tenggo/core';
import type { z } from 'zod';

/** Not a secret: the API's public address (hard rule 8 keeps secrets out of VITE_ variables). */
export const API_URL: string = import.meta.env.VITE_API_URL ?? 'http://localhost:8787';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly body: unknown,
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

/** The request never reached the API. */
export class OfflineError extends Error {
  constructor() {
    super('offline');
    this.name = 'OfflineError';
  }
}

let onDeviceRemoved: (() => void) | null = null;
/** Decision 63: the app wipes this browser when any call says its device was removed or the account is gone. */
export const whenDeviceRemoved = (fn: () => void) => void (onDeviceRemoved = fn);

export async function request<S extends z.ZodType>(
  schema: S,
  method: string,
  path: string,
  opts: { body?: unknown; token?: string } = {},
): Promise<z.output<S>> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { method, headers, ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }) });
  } catch {
    throw new OfflineError();
  }
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error = ErrorBody.safeParse(json);
    if (res.status === 401 && error.data?.error === 'device_removed') onDeviceRemoved?.();
    throw new ApiError(res.status, error.success ? error.data.error : res.status === 409 ? 'conflict' : 'internal', json);
  }
  return schema.parse(json);
}

const asConflict = (err: unknown): PushResult => {
  if (err instanceof ApiError && err.status === 409) {
    const body = ItemConflict.parse(err.body);
    return { ok: false, error: body.error, current: body.current };
  }
  throw err;
};

/** Item sync over the API, for the sync engine in packages/core. */
export function transport(token: () => Promise<string>): SyncTransport {
  return {
    pull: async (since) => request(ItemsResponse, 'GET', `/v1/items?since=${since}`, { token: await token() }),
    put: async (id, body) => {
      try {
        return { ok: true, version: (await request(ItemVersionResponse, 'PUT', `/v1/items/${id}`, { body, token: await token() })).version };
      } catch (err) {
        return asConflict(err);
      }
    },
    remove: async (id, baseVersion) => {
      try {
        return { ok: true, version: (await request(ItemVersionResponse, 'DELETE', `/v1/items/${id}?baseVersion=${baseVersion}`, { token: await token() })).version };
      } catch (err) {
        return asConflict(err);
      }
    },
  };
}
