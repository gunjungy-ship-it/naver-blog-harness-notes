import { randomUUID } from 'node:crypto';

export function validateDraftForApproval(draft) {
  if (!draft || typeof draft.title !== 'string' || !draft.title.trim() || typeof draft.body !== 'string' || !draft.body.trim()) {
    throw new Error('제목과 본문이 있는 초안이 필요합니다.');
  }
  if (!['draft', 'scheduled', 'ready'].includes(draft.status)) {
    throw new Error('게시 가능한 초안 상태가 아닙니다.');
  }
  if (/\?{3,}|\uFFFD/.test(draft.title + draft.body)) {
    throw new Error('문자 인코딩이 손상된 초안은 승인할 수 없습니다.');
  }
}

export async function contentHash(title, body) {
  const bytes = new TextEncoder().encode(JSON.stringify([title, body]));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function approveAndQueue(db, draftId, scheduledAt, now = new Date()) {
  const due = new Date(scheduledAt);
  if (!Number.isFinite(due.getTime()) || due.getTime() <= now.getTime()) throw new Error('예약 시각은 미래의 유효한 날짜여야 합니다.');
  const draft = await db.prepare('SELECT id, title, body, status FROM naver_blog_drafts WHERE id = ?').bind(draftId).first();
  validateDraftForApproval(draft);
  const hash = await contentHash(draft.title, draft.body);
  const job = { id: randomUUID(), draftId, status: 'pending', approvedAt: now.toISOString(), scheduledAt: due.toISOString(), contentHash: hash };
  await db.prepare(
    `INSERT INTO blog_delivery_jobs
      (id, draft_id, status, approved_at, approved_content_sha256, scheduled_at, created_at, updated_at)
     VALUES (?, ?, 'pending', ?, ?, ?, ?, ?)`,
  ).bind(job.id, draftId, job.approvedAt, hash, job.scheduledAt, job.approvedAt, job.approvedAt).run();
  return job;
}

export async function readApprovedDraft(db, job) {
  const draft = await db.prepare('SELECT id, title, body, status FROM naver_blog_drafts WHERE id = ?').bind(job.draftId).first();
  validateDraftForApproval(draft);
  if (await contentHash(draft.title, draft.body) !== job.contentHash) throw new Error('승인 후 본문이 변경되어 게시할 수 없습니다.');
  return draft;
}

export async function claimDueJob(db, now = new Date()) {
  const claimedAt = now.toISOString();
  const attemptId = randomUUID();
  const job = await db.prepare(
    `UPDATE blog_delivery_jobs SET status='publishing', claimed_at=?, updated_at=?
     WHERE id=(SELECT j.id FROM blog_delivery_jobs j JOIN naver_blog_drafts d ON d.id=j.draft_id
               WHERE j.status='pending' AND j.target='naver_blog' AND j.scheduled_at <= ?
                 AND d.status IN ('draft','scheduled','ready')
               ORDER BY j.scheduled_at, j.created_at LIMIT 1)
     AND status='pending'
     RETURNING id, draft_id AS draftId, approved_content_sha256 AS contentHash, scheduled_at AS scheduledAt`,
  ).bind(claimedAt, claimedAt, claimedAt).first();
  if (!job) return null;
  try {
    await db.prepare(
      `INSERT INTO blog_delivery_attempts (id, job_id, started_at, outcome) VALUES (?, ?, ?, 'started')`,
    ).bind(attemptId, job.id, claimedAt).run();
  } catch (error) {
    await db.prepare(`UPDATE blog_delivery_jobs SET status='uncertain', last_error=?, updated_at=? WHERE id=? AND status='publishing'`)
      .bind('발행 이력 기록에 실패했습니다. 네이버에서 게시 여부를 확인하세요.', claimedAt, job.id).run();
    throw error;
  }
  return { ...job, attemptId };
}

export async function markUncertain(db, job, error, now = new Date()) {
  const time = now.toISOString();
  const message = String(error).slice(0, 500);
  await db.batch([
    db.prepare(`UPDATE blog_delivery_jobs SET status='uncertain', last_error=?, updated_at=? WHERE id=? AND status='publishing'`).bind(message, time, job.id),
    db.prepare(`UPDATE blog_delivery_attempts SET outcome='uncertain', finished_at=?, error=? WHERE id=? AND outcome='started'`).bind(time, message, job.attemptId),
  ]);
}

export async function markPublished(db, job, url, now = new Date()) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'blog.naver.com') throw new Error('네이버 블로그 게시 URL을 확인할 수 없습니다.');
  const time = now.toISOString();
  await db.batch([
    db.prepare(`UPDATE blog_delivery_jobs SET status='published', published_at=?, published_url=?, updated_at=? WHERE id=? AND status='publishing'`).bind(time, parsed.href, time, job.id),
    db.prepare(`UPDATE blog_delivery_attempts SET outcome='published', finished_at=?, published_url=? WHERE id=? AND outcome='started'`).bind(time, parsed.href, job.attemptId),
    db.prepare(`UPDATE naver_blog_drafts SET status='manual_published', published_at=?, naver_post_url=?, updated_at=? WHERE id=?`).bind(time, parsed.href, time, job.draftId),
  ]);
}