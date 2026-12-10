// The Worker's Hono app. `deps` lets tests swap the clock and the email sender.
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { accountRoutes } from './account';
import { authRoutes } from './auth';
import { deviceRoutes } from './devices';
import { itemRoutes } from './items';
import { reminderRoutes } from './reminders';
import { HttpError, type AppEnv, type Deps } from './http';

export type { Deps, EmailMessage } from './http';

export function createApp(deps: Deps) {
  const app = new Hono<AppEnv>();

  app.use('*', secureHeaders());
  app.use('/v1/*', (c, next) =>
    cors({ origin: c.env.WEB_ORIGIN, allowHeaders: ['Authorization', 'Content-Type'], allowMethods: ['GET', 'POST', 'PUT', 'DELETE'], maxAge: 600 })(c, next),
  );
  app.use('/v1/*', bodyLimit({ maxSize: 10 * 1024 * 1024, onError: (c) => c.json({ error: 'bad_request' }, 413) }));
  app.use('/v1/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  /** Liveness only. Not part of the /v1 API. */
  app.get('/health', (c) => c.json({ ok: true }));

  app.route('/', authRoutes(deps));
  app.route('/', deviceRoutes(deps));
  app.route('/', itemRoutes(deps));
  app.route('/', accountRoutes(deps));
  app.route('/', reminderRoutes(deps));

  app.notFound((c) => c.json({ error: 'not_found' }, 404));
  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.code, ...err.extra }, err.status);
    // Name only: a message or a body can hold keys, codes or ciphertext (hard rules 2 and 3).
    console.error('Unhandled error:', err.name);
    return c.json({ error: 'internal' }, 500);
  });

  return app;
}
