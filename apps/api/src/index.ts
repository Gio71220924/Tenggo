import { createApp } from './app';
import { sendEmail } from './email';
import { purge } from './purge';

const app = createApp({ now: () => Date.now(), sendEmail });

export default {
  fetch: app.fetch,
  // The daily cron in wrangler.toml (decision 70).
  scheduled: (_controller, env, ctx) => ctx.waitUntil(purge(env.DB, Date.now())),
} satisfies ExportedHandler<Cloudflare.Env>;
