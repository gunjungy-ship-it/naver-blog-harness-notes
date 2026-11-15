CREATE TABLE IF NOT EXISTS cafe_coffee_topics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  keyword TEXT NOT NULL UNIQUE COLLATE NOCASE,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cafe_coffee_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_date_kst TEXT NOT NULL,
  topic_id INTEGER NOT NULL REFERENCES cafe_coffee_topics(id) ON DELETE RESTRICT,
  source_type TEXT NOT NULL CHECK (source_type IN ('blog_search', 'news_search', 'datalab')),
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  snippet TEXT,
  published_at TEXT,
  trend_ratio REAL,
  fetched_at TEXT NOT NULL,
  UNIQUE (run_date_kst, topic_id, source_type, url)
);

CREATE INDEX IF NOT EXISTS idx_cafe_coffee_sources_daily_topic
  ON cafe_coffee_sources (run_date_kst, topic_id, trend_ratio DESC);

CREATE TABLE IF NOT EXISTS cafe_coffee_generation_runs (
  run_date_kst TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('generated', 'no_sources', 'needs_credentials', 'failed')),
  draft_id TEXT REFERENCES naver_blog_drafts(id) ON DELETE SET NULL,
  keywords_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(keywords_json)),
  source_count INTEGER NOT NULL DEFAULT 0 CHECK (source_count >= 0),
  created_at TEXT NOT NULL,
  completed_at TEXT,
  error TEXT
);

INSERT OR IGNORE INTO cafe_coffee_topics (keyword, enabled, created_at) VALUES
  ('천안 카페', 1, CURRENT_TIMESTAMP),
  ('불당동 카페', 1, CURRENT_TIMESTAMP),
  ('천안 커피', 1, CURRENT_TIMESTAMP),
  ('블론드 블랙 글레이즈드 라떼', 1, CURRENT_TIMESTAMP),
  ('카페 신메뉴', 1, CURRENT_TIMESTAMP),
  ('커피 신메뉴', 1, CURRENT_TIMESTAMP);