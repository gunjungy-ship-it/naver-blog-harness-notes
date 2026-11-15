-- Drafts prepared for the daily Naver Blog handoff are separate from Threads posts.
CREATE TABLE naver_blog_drafts (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'scheduled', 'ready', 'manual_published', 'cancelled', 'failed')),
  scheduled_at TEXT,
  ready_at TEXT,
  published_at TEXT,
  naver_post_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  error TEXT,
  CHECK (length(trim(title)) > 0),
  CHECK (length(trim(body)) > 0)
);

CREATE INDEX idx_naver_blog_drafts_due
  ON naver_blog_drafts (status, scheduled_at, created_at);

-- Idempotency ledger: a draft can enter the daily handoff queue only once.
CREATE TABLE naver_blog_daily_runs (
  run_date_kst TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL REFERENCES naver_blog_drafts(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'ready'
    CHECK (status IN ('ready', 'manual_published', 'failed')),
  created_at TEXT NOT NULL,
  completed_at TEXT,
  note TEXT
);

CREATE INDEX idx_naver_blog_runs_draft ON naver_blog_daily_runs (draft_id, run_date_kst);