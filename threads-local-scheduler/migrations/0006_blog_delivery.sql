-- A draft requires explicit approval before a delivery job can be queued.
-- Jobs stuck in publishing require manual reconciliation, never automatic retry.
CREATE TABLE IF NOT EXISTS blog_delivery_jobs (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL UNIQUE REFERENCES naver_blog_drafts(id) ON DELETE RESTRICT,
  target TEXT NOT NULL DEFAULT 'naver_blog' CHECK (target = 'naver_blog'),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'publishing', 'published', 'uncertain', 'cancelled')),
  approved_at TEXT NOT NULL,
  approved_content_sha256 TEXT NOT NULL CHECK (length(approved_content_sha256) = 64),
  scheduled_at TEXT NOT NULL,
  claimed_at TEXT,
  published_at TEXT,
  published_url TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_blog_delivery_due
  ON blog_delivery_jobs (status, scheduled_at, created_at);

CREATE TABLE IF NOT EXISTS blog_delivery_attempts (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES blog_delivery_jobs(id) ON DELETE RESTRICT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('started', 'published', 'uncertain')),
  published_url TEXT,
  error TEXT
);

CREATE INDEX IF NOT EXISTS idx_blog_delivery_attempt_job ON blog_delivery_attempts (job_id, started_at);