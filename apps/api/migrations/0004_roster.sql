-- Decision 95: the device roster (opaque to the server; devices check its MAC with the vault key), its version for
-- compare-and-set, and the proof of the last rotation (crypto-spec §9, §10).
ALTER TABLE accounts ADD COLUMN roster TEXT;
ALTER TABLE accounts ADD COLUMN roster_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN rotation_proof TEXT;
