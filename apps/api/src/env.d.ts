// Bindings from wrangler.toml, and the main module, for `cloudflare:workers` env and exports.
declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
  }
  interface GlobalProps {
    mainModule: typeof import('./index');
  }
}
