CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'scheduled', 'publishing', 'published', 'failed')),
  scheduled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  threads_media_id TEXT,
  error TEXT,
  CHECK (length(CAST(text AS BLOB)) BETWEEN 1 AND 500)
);

CREATE INDEX IF NOT EXISTS idx_posts_status_scheduled_at
  ON posts (status, scheduled_at);

CREATE INDEX IF NOT EXISTS idx_posts_created_at
  ON posts (created_at DESC);