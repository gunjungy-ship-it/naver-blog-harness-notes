import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCafeCoffeeDailyDraft } from '../src/cafe-coffee-automation.js';

function fakeDb() {
  const topics = [
    { id: 1, keyword: '천안 카페' },
    { id: 2, keyword: '불당동 카페' },
    { id: 3, keyword: '천안 커피' },
    { id: 4, keyword: '블론드 블랙 글레이즈드 라떼' },
    { id: 5, keyword: '카페 신메뉴' },
    { id: 6, keyword: '커피 신메뉴' },
  ];
  const runs = [];
  const drafts = [];
  const sources = [];
  return {
    topics, runs, drafts, sources,
    prepare(sql) {
      return {
        values: [],
        bind(...values) { this.values = values; return this; },
        async first() {
          if (sql.includes('cafe_coffee_generation_runs')) return runs.find((row) => row.run_date_kst === this.values[0]) ?? null;
          return null;
        },
        async all() {
          if (sql.includes('cafe_coffee_topics')) return { results: topics };
          return { results: [] };
        },
        async run() {
          if (sql.includes('INSERT INTO cafe_coffee_sources')) {
            sources.push({ runDate: this.values[0], topicId: this.values[1], sourceType: this.values[2], title: this.values[3], url: this.values[4], snippet: this.values[5], publishedAt: this.values[6], trendRatio: this.values[7] });
          } else if (sql.includes('INSERT INTO naver_blog_drafts')) {
            drafts.push({ id: this.values[0], title: this.values[1], body: this.values[2], status: 'draft' });
          } else if (sql.includes('INSERT INTO cafe_coffee_generation_runs')) {
            const row = { run_date_kst: this.values[0], status: sql.includes("'needs_credentials'") ? 'needs_credentials' : sql.includes("'no_sources'") ? 'no_sources' : 'generated', draft_id: this.values[1] ?? null };
            const existing = runs.findIndex((item) => item.run_date_kst === row.run_date_kst);
            if (existing >= 0) runs[existing] = { ...runs[existing], ...row };
            else runs.push(row);
          }
          return { meta: { changes: 1 } };
        },
      };
    },
  };
}

function mockNaverFetch(url, options) {
  const requestUrl = new URL(url);
  if (requestUrl.pathname === '/v1/datalab/search') {
    const groups = JSON.parse(options.body).keywordGroups;
    return Promise.resolve(new Response(JSON.stringify({ results: groups.map((group, index) => ({
      title: group.groupName,
      keywords: group.keywords,
      data: [{ period: '2026-11-14', ratio: 100 - index * 10 }],
    })) }), { status: 200 }));
  }
  const query = requestUrl.searchParams.get('query');
  return Promise.resolve(new Response(JSON.stringify({ items: [{
    title: `<b>${query}</b> 인기 카페 신메뉴`,
    link: `https://example.test/blog/${encodeURIComponent(query)}`,
    description: `${query} 관련 검색 결과 요약`,
    postdate: '20261114',
  }] }), { status: 200 }));
}

test('without Naver credentials daily generator records needs_credentials, not an invented post', async () => {
  const DB = fakeDb();
  const timestamp = Date.parse('2026-11-15T00:00:00.000Z');
  const result = await generateCafeCoffeeDailyDraft(DB, {}, timestamp, mockNaverFetch);
  assert.equal(result.status, 'needs_credentials');
  assert.equal(DB.drafts.length, 0);
});

test('with official API credentials, stores searchable source citations and one reviewable draft', async () => {
  const DB = fakeDb();
  const timestamp = Date.parse('2026-11-15T00:00:00.000Z');
  const env = { NAVER_CLIENT_ID: 'test-id', NAVER_CLIENT_SECRET: 'test-secret' };
  const result = await generateCafeCoffeeDailyDraft(DB, env, timestamp, mockNaverFetch);
  assert.equal(result.status, 'generated');
  assert.equal(DB.drafts.length, 1);
  assert.ok(DB.sources.length > 0);
  assert.match(DB.drafts[0].title, /카페|커피/);
  assert.match(DB.drafts[0].body, /출처:/);
  assert.match(DB.drafts[0].body, /https:\/\/example\.test\/blog/);
  assert.match(DB.drafts[0].body, /검토/);
  assert.equal(DB.drafts[0].status, 'draft');
});

test('same KST date is idempotent and does not create a second daily draft', async () => {
  const DB = fakeDb();
  const timestamp = Date.parse('2026-11-15T00:00:00.000Z');
  const env = { NAVER_CLIENT_ID: 'test-id', NAVER_CLIENT_SECRET: 'test-secret' };
  const first = await generateCafeCoffeeDailyDraft(DB, env, timestamp, mockNaverFetch);
  const second = await generateCafeCoffeeDailyDraft(DB, env, timestamp + 60_000, mockNaverFetch);
  assert.equal(first.status, 'generated');
  assert.equal(second.duplicate, true);
  assert.equal(DB.drafts.length, 1);
});