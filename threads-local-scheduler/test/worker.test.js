import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';

function fakeDb() {
  const rows = [];
  const series = [];
  const tags = [];
  const postTags = [];
  const seriesTags = [];
  return {
    rows, series, tags, postTags, seriesTags,
    prepare(sql) {
      return {
        values: [],
        bind(...values) { this.values = values; return this; },
        async run() {
          if (sql.includes('INSERT INTO tags')) {
            if (!tags.some((tag) => tag.name.toLowerCase() === this.values[0].toLowerCase())) tags.push({ id: tags.length + 1, name: this.values[0] });
          } else if (sql.includes('INSERT OR IGNORE INTO post_tags')) {
            postTags.push({ post_id: this.values[0], tag_id: this.values[1] });
          } else if (sql.includes('INSERT OR IGNORE INTO series_tags')) {
            seriesTags.push({ series_id: this.values[0], tag_id: this.values[1] });
          } else if (sql.includes('INSERT INTO post_series')) {
            series.push({ id: this.values[0], title: this.values[1], min_posts: this.values[2], max_posts: this.values[3], status: this.values[4], scheduled_at: this.values[5], created_at: this.values[6], updated_at: this.values[7] });
          } else if (sql.includes('INSERT INTO posts')) {
            const isPart = sql.includes('series_id');
            const seriesId = isPart ? this.values[2] : null;
            const partNumber = isPart ? this.values[3] : null;
            if (seriesId && rows.some((row) => row.series_id === seriesId && row.part_number === partNumber)) throw new Error('UNIQUE constraint failed: posts.series_id, posts.part_number');
            rows.push({ id: this.values[0], text: this.values[1], series_id: seriesId, part_number: partNumber, status: isPart ? this.values[4] : this.values[2], scheduled_at: isPart ? null : this.values[3], created_at: isPart ? this.values[5] : this.values[4], updated_at: isPart ? this.values[6] : this.values[5] });
          }
          return { success: true, meta: { changes: 1 } };
        },
        async all() {
          if (sql.includes('JOIN tags t ON t.id = r.tag_id') && sql.includes('post_tags')) return { results: postTags.filter((link) => link.post_id === this.values[0]).map((link) => ({ name: tags.find((tag) => tag.id === link.tag_id).name })) };
          if (sql.includes('JOIN tags t ON t.id = r.tag_id') && sql.includes('series_tags')) return { results: seriesTags.filter((link) => link.series_id === this.values[0]).map((link) => ({ name: tags.find((tag) => tag.id === link.tag_id).name })) };
          if (sql.includes('FROM post_series')) return { results: series.map((item) => ({ ...item, partCount: rows.filter((row) => row.series_id === item.id).length })) };
          if (sql.includes('FROM posts WHERE series_id')) return { results: rows.filter((row) => row.series_id === this.values[0]).map((row) => ({ ...row, partNumber: row.part_number })) };
          return { results: rows.map((row) => ({ ...row })) };
        },
        async first() {
          if (sql.includes('FROM tags')) return tags.find((tag) => tag.name.toLowerCase() === this.values[0].toLowerCase()) ?? null;
          if (sql.includes('FROM post_series')) { const item = series.find((row) => row.id === this.values[0]); return item ? { ...item, minPosts: item.min_posts, maxPosts: item.max_posts } : null; }
          return null;
        },
      };
    },
  };
}

const env = (DB) => ({ DB, ACCESS_PROTECTED_HOSTS: 'localhost' });

test('POST saves draft to D1 and GET lists saved posts on allow-listed host', async () => {
  const DB = fakeDb();
  const response = await worker.fetch(new Request('http://localhost:8787/api/posts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: '내가 쓴 스레드 초안' }) }), env(DB));
  const created = await response.json();
  assert.equal(response.status, 201);
  assert.equal(created.post.status, 'draft');
  const listed = await worker.fetch(new Request('http://localhost:8787/api/posts'), env(DB));
  assert.equal((await listed.json()).posts.length, 1);
});

test('public workers.dev host is denied before any private data is returned', async () => {
  const DB = fakeDb();
  for (const path of ['/api/posts', '/api/series', '/api/naver-blog/drafts', '/']) {
    const response = await worker.fetch(new Request(`https://public.workers.dev${path}`), env(DB));
    assert.equal(response.status, 403, path);
  }
});

test('validates text and series endpoints on allow-listed hostname', async () => {
  const DB = fakeDb();
  const send = (body) => worker.fetch(new Request('http://localhost/api/posts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), env(DB));
  assert.equal((await send({ text: ' ' })).status, 400);
  assert.equal((await send({ text: '가'.repeat(167) })).status, 400);
  assert.equal((await send({ text: 'ok', scheduledAt: '2000-01-01T00:00:00Z' })).status, 400);
  const created = await worker.fetch(new Request('http://localhost/api/series', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'AI 로그', tags: ['AI Threads', '생성형AI', '#개발'], minPosts: 2, maxPosts: 7 }) }), env(DB));
  const { series: item } = await created.json();
  assert.equal(created.status, 201);
  assert.deepEqual(item.tags, ['AI Threads', '생성형AI', '개발']);
  for (const [partNumber, text] of [[1, '첫째'], [2, '둘째']]) {
    const result = await worker.fetch(new Request(`http://localhost/api/series/${item.id}/parts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ partNumber, text }) }), env(DB));
    assert.equal(result.status, 201);
  }
  const detail = await worker.fetch(new Request(`http://localhost/api/series/${item.id}`), env(DB));
  const value = await detail.json();
  assert.deepEqual(value.parts.map((part) => part.displayLabel), ['1/2', '2/2']);
});