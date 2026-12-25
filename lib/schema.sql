-- Idempotent: runs on every deploy.
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  recovery_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
-- Timestamps below are client epoch milliseconds, used for last-write-wins sync.
CREATE TABLE IF NOT EXISTS songs (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key text NOT NULL,
  title text NOT NULL,
  artist text NOT NULL,
  lyrics text,              -- only for lyrics the user pasted in
  source text NOT NULL,
  target text NOT NULL,
  deleted boolean NOT NULL,
  updated_at bigint NOT NULL,
  PRIMARY KEY (user_id, key)
);
CREATE TABLE IF NOT EXISTS reviews (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  song_key text NOT NULL,
  line_key text NOT NULL,
  level int NOT NULL,
  next_review bigint NOT NULL,
  updated_at bigint NOT NULL,
  PRIMARY KEY (user_id, song_key, line_key)
);
CREATE TABLE IF NOT EXISTS rate_limits (
  key text PRIMARY KEY,
  count int NOT NULL,
  resets_at timestamptz NOT NULL
);
