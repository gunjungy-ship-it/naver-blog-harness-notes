import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { runCafeCoffeeDaily } from '../src/cafe-coffee-automation.js';

function fakeDb() {
  const drafts = [];
  const runs = [];
  return {
    drafts,
    runs,
    prepare(sql) {
      return {
        values: [],
        bind(...values) { this.values = values; return this; },
        async run() {
          if (sql.includes('INSERT INTO naver_blog_drafts')) {
            drafts.push({ id: this.values[0], title: this.values[1], body: this.values[2], status: this.values[3], scheduled_at: this.values[4], created_at: this.values[5], updated_at: this.values[6] });
          } else if (sql.includes('INSERT INTO naver_blog_daily_runs')) {
            if (runs.some((row) => row.run_date_kst === this.values[0])) return { meta: { changes: 0 } };
            runs.push({ run_date_kst: this.values[0], draft_id: this.values[1], status: 'ready', created_at: this.values[2] });
            return { meta: { changes: 1 } };
          } else if (sql.includes("UPDATE naver_blog_drafts SET status = 'ready'")) {
            const row = drafts.find((draft) => draft.id === this.values[2]);
            if (row) { row.status = 'ready'; row.ready_at = this.values[0]; row.updated_at = this.values[1]; }
          }
          return { meta: { changes: 1 } };
        },
        async first() {
          if (sql.includes('FROM naver_blog_daily_runs')) {
            const row = runs.find((item) => item.run_date_kst === this.values[0]);
            return row ? { runDate: row.run_date_kst, draftId: row.draft_id, status: row.status, createdAt: row.created_at } : null;
          }
          if (sql.includes('FROM naver_blog_drafts')) {
            const now = this.values[0];
            const row = drafts.filter((draft) => ['draft', 'scheduled'].includes(draft.status) && (!draft.scheduled_at || draft.scheduled_at <= now))
              .sort((a, b) => (a.scheduled_at ?? '9999').localeCompare(b.scheduled_at ?? '9999') || a.created_at.localeCompare(b.created_at))[0];
            return row ? { id: row.id, title: row.title, body: row.body, status: row.status, scheduledAt: row.scheduled_at } : null;
          }
          return null;
        },
        async all() { return { results: drafts }; },
      };
    },
  };
}

async function addDraft(DB, { title, body, scheduledAt } = {}) {
  return worker.fetch(new Request('https://local/api/naver-blog/drafts', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title, body, scheduledAt }),
  }), { DB, ACCESS_PROTECTED_HOSTS: 'local' });
}

test('Naver Blog draft API stores draft only; it never publishes', async () => {
  const DB = fakeDb();
  const response = await addDraft(DB, { title: '학부형 일기', body: '네이버 블로그 초안 본문' });
  const result = await response.json();
  assert.equal(response.status, 201);
  assert.equal(result.draft.status, 'draft');
  assert.equal(DB.drafts.length, 1);
});

test('public workers.dev hostname does not expose draft JSON or create drafts', async () => {
  const DB = fakeDb();
  const getResponse = await worker.fetch(new Request('https://public.workers.dev/api/naver-blog/drafts'), { DB });
  const postResponse = await worker.fetch(new Request('https://public.workers.dev/api/naver-blog/drafts', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'private', body: 'private body' }),
  }), { DB });
  assert.equal(getResponse.status, 403);
  assert.equal(postResponse.status, 403);
  assert.equal(DB.drafts.length, 0);
});

test('scheduled handler does nothing while Naver research is disabled', async () => {
  const DB = fakeDb();
  await worker.scheduled({ scheduledTime: Date.parse('2026-11-15T00:01:00.000Z'), cron: '0 0 * * *' }, { DB }, { waitUntil() {} });
  assert.equal(DB.drafts.length, 0);
  assert.equal(DB.runs.length, 0);
});

test('cafe/coffee workflow requiring credentials reports needs_credentials', async () => {
  const DB = fakeDb();
  const result = await runCafeCoffeeDaily(DB, {}, Date.parse('2026-11-17T00:00:00.000Z'));
  assert.equal(result.status, 'needs_credentials');
});