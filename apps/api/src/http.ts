// Request parsing, responses and errors. Every body is checked against the wire schemas in both directions.
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { z } from 'zod';
import { fromHex, sha256, base64UrlNoPad, utf8, type ErrorCode } from '@tenggo/core/server';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface Deps {
  /** Unix milliseconds. */
  now: () => number;
  sendEmail: (env: Cloudflare.Env, message: EmailMessage) => Promise<void>;
}

export type AppEnv = { Bindings: Cloudflare.Env; Variables: { session: Session } };

export interface Session {
  deviceId: string;
  accountId: string;
}

export class HttpError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: ErrorCode,
    readonly extra: { retryAfter?: number; triesLeft?: number } = {},
  ) {
    super(code);
    this.name = 'HttpError';
  }
}

export const fail = (status: ContentfulStatusCode, code: ErrorCode, extra?: { retryAfter?: number; triesLeft?: number }) =>
  new HttpError(status, code, extra);

export async function readJson<S extends z.ZodType>(c: Context<AppEnv>, schema: S): Promise<z.output<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw fail(400, 'bad_request');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw fail(400, 'bad_request');
  return parsed.data;
}

export function readQuery<S extends z.ZodType>(c: Context<AppEnv>, schema: S): z.output<S> {
  const parsed = schema.safeParse(c.req.query());
  if (!parsed.success) throw fail(400, 'bad_request');
  return parsed.data;
}

/** Validates the response too: a body that breaks its schema is a bug and becomes a 500. */
export const send = <S extends z.ZodType>(c: Context<AppEnv>, schema: S, body: z.input<S>, status: ContentfulStatusCode = 200) =>
  c.json(schema.parse(body) as object, status);

export const seconds = (ms: number) => Math.floor(ms / 1000);

/** Secrets are 32 bytes as hex; a missing or short one stops the request instead of weakening it. */
export function secret(hex: string | undefined): Uint8Array {
  if (!hex || !/^[0-9a-f]{64}$/i.test(hex)) throw new Error('A server secret is missing or malformed');
  return fromHex(hex);
}

/** Opaque key for rate limits and email codes: never the address or IP itself. */
export const hashKey = async (value: string) => base64UrlNoPad(await sha256(utf8(value)));

export const clientIp = (c: Context<AppEnv>) => c.req.header('cf-connecting-ip') ?? 'unknown';
