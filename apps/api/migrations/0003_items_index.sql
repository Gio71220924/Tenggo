-- Decision 94: the reminder cron looks up each account's newest entry item.
CREATE INDEX items_account_kind_updated ON items (account_id, kind, updated_at);
