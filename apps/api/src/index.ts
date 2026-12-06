import { Hono } from 'hono';

const app = new Hono<{ Bindings: Cloudflare.Env }>();

/** Liveness only. Not part of the /v1 API. */
app.get('/health', (c) => c.json({ ok: true }));

export default app;
