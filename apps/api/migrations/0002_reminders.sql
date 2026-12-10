-- Web reminders (decisions 80 to 85): one row per browser that turned Daily Reminder on. The schedule and the push
-- endpoint only; nothing about entries.
CREATE TABLE reminders (
  device_id TEXT PRIMARY KEY REFERENCES devices (id),
  account_id TEXT NOT NULL REFERENCES accounts (id),
  endpoint TEXT NOT NULL,
  -- Local time "HH:MM" in 15-minute steps.
  time TEXT NOT NULL,
  -- Bit 0 = Monday ... bit 6 = Sunday.
  days INTEGER NOT NULL CHECK (days BETWEEN 1 AND 127),
  -- IANA zone, e.g. Asia/Jakarta.
  time_zone TEXT NOT NULL,
  -- Local date (YYYY-MM-DD) of the last reminder sent, so a day gets at most one.
  last_sent TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX reminders_by_account ON reminders (account_id);
