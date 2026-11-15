-- Extend single posts with flexible tags and reply-chain ordering.
ALTER TABLE posts ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(tags_json) AND json_type(tags_json) = 'array');
ALTER TABLE posts ADD COLUMN series_id TEXT;
ALTER TABLE posts ADD COLUMN part_number INTEGER;
ALTER TABLE posts ADD COLUMN part_count INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS idx_posts_series_part_unique
  ON posts (series_id, part_number)
  WHERE series_id IS NOT NULL AND part_number IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_posts_series_order
  ON posts (series_id, part_number);

-- One row per logical thread series; the limits are configurable per series.
CREATE TABLE IF NOT EXISTS post_series (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(tags_json) AND json_type(tags_json) = 'array'),
  min_posts INTEGER NOT NULL DEFAULT 1 CHECK (min_posts >= 1),
  max_posts INTEGER NOT NULL DEFAULT 5 CHECK (max_posts >= min_posts),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'scheduled', 'publishing', 'published', 'failed')),
  scheduled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  error TEXT
);

CREATE INDEX IF NOT EXISTS idx_post_series_status_schedule
  ON post_series (status, scheduled_at);