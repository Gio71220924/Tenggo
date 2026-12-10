// Bindings from wrangler.toml and secrets (docs/accounts-and-secrets.md), for `cloudflare:workers`.
declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    /** 32 bytes as hex. Fake salts for unknown emails. */
    FAKE_SALT_SECRET: string;
    /** 32 bytes as hex. HMAC key for stored email codes. */
    EMAIL_CODE_SECRET: string;
    /** 32 bytes as hex. Signs access tokens. */
    ACCESS_TOKEN_SECRET: string;
    /** Resend API key; unset in tests, which use a fake sender. */
    RESEND_API_KEY?: string;
    EMAIL_FROM: string;
    /** `resend` (default) or `test-outbox` for the local Playwright run (decision 41). */
    EMAIL_TRANSPORT?: string;
    /** The web app's origin, the only one allowed by CORS. */
    WEB_ORIGIN: string;
    /** Web Push sender key (decision 81): the public point (base64url, uncompressed) and the private scalar. */
    VAPID_PUBLIC_KEY: string;
    VAPID_PRIVATE_KEY: string;
  }
  interface GlobalProps {
    mainModule: typeof import('./index');
  }
}
