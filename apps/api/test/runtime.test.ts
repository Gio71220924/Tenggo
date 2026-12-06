// The Worker and its local D1 in workerd (decision 33).
// libsodium does not load in workerd (decision 32); server crypto vectors are tested with the WebCrypto helpers.
import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

describe('runtime', () => {
  it('serves /health', async () => {
    const res = await exports.default.fetch('http://api.test/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('has a local D1', async () => {
    expect(await env.DB.prepare('select 1 as one').first()).toEqual({ one: 1 });
  });
});
