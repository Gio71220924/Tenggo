-- Test only (decision 41): where EMAIL_TRANSPORT=test-outbox puts messages for Playwright to read.
-- Applied by scripts/e2e-serve.mjs to a local D1. Never apply it to a remote database.
create table if not exists dev_outbox (
  id integer primary key autoincrement,
  to_addr text not null,
  subject text not null,
  body text not null,
  created_at integer not null
);
