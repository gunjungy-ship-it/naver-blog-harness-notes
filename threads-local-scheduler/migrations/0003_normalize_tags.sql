-- Normalize tag values and their many-to-many relationships.
CREATE TABLE tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
    CHECK (length(CAST(name AS BLOB)) BETWEEN 1 AND 100)
);

CREATE TABLE post_tags (
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE RESTRICT,
  PRIMARY KEY (post_id, tag_id)
);

CREATE TABLE series_tags (
  series_id TEXT NOT NULL REFERENCES post_series(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE RESTRICT,
  PRIMARY KEY (series_id, tag_id)
);

CREATE INDEX idx_post_tags_tag ON post_tags (tag_id, post_id);
CREATE INDEX idx_series_tags_tag ON series_tags (tag_id, series_id);

-- Migrate any existing JSON tag arrays before removing the denormalized columns.
WITH all_tags(name) AS (
  SELECT DISTINCT trim(value) FROM posts, json_each(posts.tags_json)
  UNION
  SELECT DISTINCT trim(value) FROM post_series, json_each(post_series.tags_json)
)
INSERT OR IGNORE INTO tags (name)
SELECT name FROM all_tags WHERE name <> '';

INSERT OR IGNORE INTO post_tags (post_id, tag_id)
SELECT posts.id, tags.id
FROM posts, json_each(posts.tags_json) AS jt
JOIN tags ON tags.name = trim(jt.value) COLLATE NOCASE;

INSERT OR IGNORE INTO series_tags (series_id, tag_id)
SELECT post_series.id, tags.id
FROM post_series, json_each(post_series.tags_json) AS jt
JOIN tags ON tags.name = trim(jt.value) COLLATE NOCASE;

-- Rebuild posts to remove the JSON tag column, redundant part_count, and enforce
-- series/part referential integrity while preserving current rows and indexes.
CREATE TABLE posts_normalized (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL CHECK (length(CAST(text AS BLOB)) BETWEEN 1 AND 500),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'scheduled', 'publishing', 'published', 'failed')),
  scheduled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  threads_media_id TEXT,
  error TEXT,
  series_id TEXT REFERENCES post_series(id) ON DELETE CASCADE,
  part_number INTEGER CHECK (part_number IS NULL OR part_number >= 1),
  CHECK ((series_id IS NULL AND part_number IS NULL) OR (series_id IS NOT NULL AND part_number IS NOT NULL)),
  UNIQUE (series_id, part_number)
);

INSERT INTO posts_normalized (
  id, text, status, scheduled_at, created_at, updated_at, published_at,
  threads_media_id, error, series_id, part_number
)
SELECT id, text, status, scheduled_at, created_at, updated_at, published_at,
       threads_media_id, error, series_id, part_number
FROM posts;

DROP TABLE posts;
ALTER TABLE posts_normalized RENAME TO posts;

CREATE INDEX idx_posts_status_scheduled_at ON posts (status, scheduled_at);
CREATE INDEX idx_posts_created_at ON posts (created_at DESC);
CREATE INDEX idx_posts_series_order ON posts (series_id, part_number);

-- Remove JSON tag arrays from series; tags now live only in series_tags.
CREATE TABLE post_series_normalized (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  min_posts INTEGER NOT NULL DEFAULT 1 CHECK (min_posts >= 1),
  max_posts INTEGER NOT NULL DEFAULT 5 CHECK (max_posts >= min_posts AND max_posts <= 100),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'scheduled', 'publishing', 'published', 'failed')),
  scheduled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  error TEXT
);

INSERT INTO post_series_normalized (
  id, title, min_posts, max_posts, status, scheduled_at, created_at,
  updated_at, published_at, error
)
SELECT id, title, min_posts, max_posts, status, scheduled_at, created_at,
       updated_at, published_at, error
FROM post_series;

DROP TABLE post_series;
ALTER TABLE post_series_normalized RENAME TO post_series;

CREATE INDEX idx_post_series_status_schedule ON post_series (status, scheduled_at);