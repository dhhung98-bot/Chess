ALTER TABLE rooms ADD COLUMN history_fen TEXT;
ALTER TABLE rooms ADD COLUMN history_moves TEXT NOT NULL DEFAULT '[]';
ALTER TABLE runs ADD COLUMN history_fen TEXT;
ALTER TABLE runs ADD COLUMN history_moves TEXT NOT NULL DEFAULT '[]';
ALTER TABLE runs ADD COLUMN round_no INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN completed_round TEXT;

CREATE TABLE coach_usage (
  account_key TEXT NOT NULL REFERENCES accounts(account_key) ON DELETE CASCADE,
  day TEXT NOT NULL,
  used INTEGER NOT NULL CHECK (used >= 0),
  PRIMARY KEY (account_key, day)
);

CREATE TABLE saved_games (
  account_key TEXT NOT NULL REFERENCES accounts(account_key) ON DELETE CASCADE,
  id TEXT NOT NULL,
  mode TEXT NOT NULL,
  color TEXT NOT NULL,
  initial_fen TEXT NOT NULL,
  moves TEXT NOT NULL,
  plies INTEGER NOT NULL,
  result TEXT NOT NULL,
  revision INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  analysis TEXT,
  PRIMARY KEY (account_key, id)
);
CREATE INDEX saved_games_recency ON saved_games(account_key, updated_at DESC, id);
