CREATE TABLE accounts (
  account_key TEXT PRIMARY KEY NOT NULL,
  username TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE account_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  account_key TEXT NOT NULL REFERENCES accounts(account_key),
  expires_at INTEGER NOT NULL
);

CREATE INDEX account_sessions_expiry ON account_sessions(account_key, expires_at);
