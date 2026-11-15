import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { approveAndQueue, claimDueJob, contentHash, markPublished, markUncertain, readApprovedDraft, validateDraftForApproval } from '../src/blog-delivery.js';

async function testDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON');
  sqlite.exec(await readFile(new URL('../migrations/0004_naver_blog_queue.sql', import.meta.url), 'utf8'));
  sqlite.exec(await readFile(new URL('../migrations/0006_blog_delivery.sql', import.meta.url), 'utf8'));
  return {
    sqlite,
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async first() { return sqlite.prepare(sql).get(...values) ?? null; },
        async run() { const result = sqlite.prepare(sql).run(...values); return { meta: { changes: Number(result.changes) } }; },
      };
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try { for (const stmt of statements) await stmt.run(); sqlite.exec('COMMIT'); }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
}

const now = new Date('2026-11-15T00:00:00Z');
const later = '2026-11-16T00:00:00Z';

test('corrupt or incomplete drafts cannot be approved', () => {
  assert.throws(() => validateDraftForApproval({ title: '??? ??', body: '???', status: 'ready' }), /인코딩/);
  assert.throws(() => validateDraftForApproval({ title: 'title', body: '', status: 'draft' }), /제목과 본문/);
  assert.throws(() => validateDraftForApproval({ title: 'title', body: 'body', status: 'manual_published' }), /상태/);
});

test('queue claims once, preserves approval hash, and refuses duplicate jobs', async (t) => {
  const db = await testDb(); t.after(() => db.sqlite.close());
  db.sqlite.prepare(`INSERT INTO naver_blog_drafts(id,title,body,status,created_at,updated_at) VALUES(?,?,?,'draft',?,?)`).run('draft-1', '제목', '본문', now.toISOString(), now.toISOString());
  const job = await approveAndQueue(db, 'draft-1', later, now);
  assert.equal(job.contentHash, await contentHash('제목', '본문'));
  await assert.rejects(approveAndQueue(db, 'draft-1', later, now), /UNIQUE/);
  assert.equal(await claimDueJob(db, now), null);
  const claimed = await claimDueJob(db, new Date('2026-11-16T00:00:01Z'));
  assert.equal(claimed.id, job.id);
  assert.equal((await readApprovedDraft(db, claimed)).body, '본문');
  assert.equal(await claimDueJob(db, new Date('2026-11-16T00:00:02Z')), null);
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM blog_delivery_attempts').get().n, 1);
});

test('edited content cannot be published using an earlier approval', async (t) => {
  const db = await testDb(); t.after(() => db.sqlite.close());
  db.sqlite.prepare(`INSERT INTO naver_blog_drafts(id,title,body,status,created_at,updated_at) VALUES(?,?,?,'draft',?,?)`).run('draft-edit', '제목', '원본', now.toISOString(), now.toISOString());
  await approveAndQueue(db, 'draft-edit', later, now);
  db.sqlite.prepare('UPDATE naver_blog_drafts SET body=? WHERE id=?').run('수정된 내용', 'draft-edit');
  const job = await claimDueJob(db, new Date('2026-11-16T00:00:01Z'));
  await assert.rejects(readApprovedDraft(db, job), /변경/);
});

test('uncertain delivery is never retried automatically', async (t) => {
  const db = await testDb(); t.after(() => db.sqlite.close());
  db.sqlite.prepare(`INSERT INTO naver_blog_drafts(id,title,body,status,created_at,updated_at) VALUES(?,?,?,'draft',?,?)`).run('draft-2', '제목', '본문', now.toISOString(), now.toISOString());
  await approveAndQueue(db, 'draft-2', later, now);
  const job = await claimDueJob(db, new Date('2026-11-16T00:00:01Z'));
  await markUncertain(db, job, '응답 확인 실패');
  assert.equal(await claimDueJob(db, new Date('2026-11-17T00:00:00Z')), null);
  assert.equal(db.sqlite.prepare('SELECT status FROM blog_delivery_jobs').get().status, 'uncertain');
});

test('confirmed URL records success atomically', async (t) => {
  const db = await testDb(); t.after(() => db.sqlite.close());
  db.sqlite.prepare(`INSERT INTO naver_blog_drafts(id,title,body,status,created_at,updated_at) VALUES(?,?,?,'draft',?,?)`).run('draft-3', '제목', '본문', now.toISOString(), now.toISOString());
  await approveAndQueue(db, 'draft-3', later, now);
  const job = await claimDueJob(db, new Date('2026-11-16T00:00:01Z'));
  await assert.rejects(markPublished(db, job, 'https://example.com/'), /네이버/);
  await markPublished(db, job, 'https://blog.naver.com/example/123');
  assert.equal(db.sqlite.prepare('SELECT status FROM blog_delivery_jobs').get().status, 'published');
  assert.equal(db.sqlite.prepare('SELECT naver_post_url FROM naver_blog_drafts').get().naver_post_url, 'https://blog.naver.com/example/123');
});