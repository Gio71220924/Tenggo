// Test-only bindings (vitest.config.ts).
declare namespace Cloudflare {
  interface Env {
    TEST_MIGRATIONS: import('cloudflare:test').D1Migration[];
  }
}

declare module '*.sql?raw' {
  const sql: string;
  export default sql;
}
