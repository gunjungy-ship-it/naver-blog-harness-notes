import { POSTS_PAGE } from './posts-page.js';
import { recordCafeCoffeeRunFailure, runCafeCoffeeDaily } from './cafe-coffee-automation.js';
import { randomUUID } from 'node:crypto';

export { generateCafeCoffeeDailyDraft } from './cafe-coffee-automation.js';

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

const TAG_RELATIONS = {
  posts: { table: 'post_tags', ownerKey: 'post_id' },
  series: { table: 'series_tags', ownerKey: 'series_id' },
};

function corsHeaders(request) {
  const origin = request.headers.get('origin');
  const allowedOrigin = origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
    ? origin
    : 'http://localhost:8787';
  return {
    'access-control-allow-origin': allowedOrigin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
  };
}

function json(body, status = 200, request) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...corsHeaders(request) },
  });
}

function jsonNoStore(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store' },
  });
}

function protectedJson(body, status, request, env) {
  const url = new URL(request.url);
  const protectedHosts = (env.ACCESS_PROTECTED_HOSTS || '').split(',').map((host) => host.trim().toLowerCase()).filter(Boolean);
  if (!protectedHosts.includes(url.hostname.toLowerCase())) {
    return new Response('Access-protected hostname required.', {
      status: 403,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    });
  }
  return jsonNoStore(body, status);
}

function validateText(value) {
  if (typeof value !== 'string' || !value.trim()) return '게시글 문구를 입력하세요.';
  if (new TextEncoder().encode(value).length > 500) return '게시글은 UTF-8 기준 500바이트 이하여야 합니다.';
  return null;
}

function validateSchedule(value) {
  if (value == null || value === '') return { value: null, error: null };
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return { value: null, error: '예약 시각을 유효한 ISO 날짜 형식으로 입력하세요.' };
  if (date.getTime() <= Date.now()) return { value: null, error: '예약 시각은 현재 시각보다 뒤여야 합니다.' };
  return { value: date.toISOString(), error: null };
}

function normalizeTags(value) {
  if (value == null) return { tags: [], error: null };
  if (!Array.isArray(value)) return { tags: null, error: 'tags는 문자열 배열이어야 합니다.' };
  const tags = [...new Set(value.map((tag) => typeof tag === 'string' ? tag.trim().replace(/^#/, '') : ''))];
  if (tags.some((tag) => !tag)) return { tags: null, error: '태그는 비어 있지 않은 문자열이어야 합니다.' };
  if (tags.length > 10) return { tags: null, error: '태그는 게시글당 최대 10개까지 저장할 수 있습니다.' };
  if (tags.some((tag) => new TextEncoder().encode(tag).length > 100)) {
    return { tags: null, error: '각 태그는 UTF-8 기준 100바이트 이하여야 합니다.' };
  }
  return { tags, error: null };
}

function validateSeriesLimits(minPosts, maxPosts) {
  const min = minPosts ?? 1;
  const max = maxPosts ?? 5;
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max < min || max > 100) {
    return { min: null, max: null, error: 'minPosts/maxPosts는 1~100 정수여야 하며 maxPosts는 minPosts 이상이어야 합니다.' };
  }
  return { min, max, error: null };
}

async function getTags(db, kind, ownerId) {
  const relation = TAG_RELATIONS[kind];
  const result = await db.prepare(
    `SELECT t.name FROM ${relation.table} r JOIN tags t ON t.id = r.tag_id WHERE r.${relation.ownerKey} = ? ORDER BY t.name COLLATE NOCASE`,
  ).bind(ownerId).all();
  return (result.results ?? []).map((row) => row.name);
}

async function hydratePostTags(db, posts) {
  return Promise.all(posts.map(async (post) => ({
    ...post,
    tags: await getTags(db, 'posts', post.id),
  })));
}

async function hydrateSeriesTags(db, seriesItems) {
  return Promise.all(seriesItems.map(async (series) => ({
    ...series,
    tags: await getTags(db, 'series', series.id),
  })));
}

async function linkTags(db, kind, ownerId, names) {
  const relation = TAG_RELATIONS[kind];
  for (const name of names) {
    await db.prepare('INSERT INTO tags (name) VALUES (?) ON CONFLICT(name) DO NOTHING').bind(name).run();
    const tag = await db.prepare('SELECT id FROM tags WHERE name = ? COLLATE NOCASE').bind(name).first();
    await db.prepare(
      `INSERT OR IGNORE INTO ${relation.table} (${relation.ownerKey}, tag_id) VALUES (?, ?)`,
    ).bind(ownerId, tag.id).run();
  }
}

function kstDateKey(timestampMs) {
  return new Date(timestampMs + KST_OFFSET_MS).toISOString().slice(0, 10);
}

async function prepareNaverBlogDailyDraft(db, timestampMs = Date.now()) {
  const runDate = kstDateKey(timestampMs);
  const existing = await db.prepare(
    `SELECT run_date_kst AS runDate, draft_id AS draftId, status, created_at AS createdAt
     FROM naver_blog_daily_runs WHERE run_date_kst = ?`,
  ).bind(runDate).first();
  if (existing) return { ...existing, duplicate: true };

  const now = new Date(timestampMs).toISOString();
  const candidate = await db.prepare(
    `SELECT id, title, body, status, scheduled_at AS scheduledAt
     FROM naver_blog_drafts
     WHERE status IN ('draft', 'scheduled')
       AND (scheduled_at IS NULL OR scheduled_at <= ?)
     ORDER BY CASE WHEN scheduled_at IS NULL THEN 1 ELSE 0 END,
              scheduled_at ASC, created_at ASC
     LIMIT 1`,
  ).bind(now).first();
  if (!candidate) return { runDate, status: 'no_due_draft', duplicate: false };

  // The unique run-date key makes repeated Cron invocations idempotent.
  const result = await db.prepare(
    `INSERT INTO naver_blog_daily_runs (run_date_kst, draft_id, status, created_at, note)
     VALUES (?, ?, 'ready', ?, '자동 게시가 아닌 수동 게시 대기 상태로 준비됨')
     ON CONFLICT(run_date_kst) DO NOTHING`,
  ).bind(runDate, candidate.id, now).run();
  if (result.meta?.changes === 0) {
    const row = await db.prepare(
      `SELECT run_date_kst AS runDate, draft_id AS draftId, status, created_at AS createdAt
       FROM naver_blog_daily_runs WHERE run_date_kst = ?`,
    ).bind(runDate).first();
    return { ...row, duplicate: true };
  }

  await db.prepare(
    `UPDATE naver_blog_drafts SET status = 'ready', ready_at = ?, updated_at = ? WHERE id = ?`,
  ).bind(now, now, candidate.id).run();
  return { runDate, draftId: candidate.id, title: candidate.title, status: 'ready', duplicate: false };
}

export default {
  async scheduled(controller, env, ctx) {
    if (env.ENABLE_NAVER_RESEARCH !== 'true') {
      console.log('cafe-coffee-daily-draft disabled: Naver API terms and credentials require review');
      return;
    }
    try {
      const result = await runCafeCoffeeDaily(env.DB, env, controller.scheduledTime ?? Date.now());
      console.log('cafe-coffee-daily-draft', JSON.stringify(result));
      if (result.status === 'generated' && !result.duplicate && env.NAVER_READY_WEBHOOK_URL) {
        const response = await fetch(env.NAVER_READY_WEBHOOK_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            type: 'cafe_coffee_blog_draft_ready',
            message: '오늘의 카페·커피 트렌드 초안이 D1에 생성되었습니다. 출처와 문구를 검토한 후 수동 게시하세요.',
            ...result,
          }),
        });
        if (!response.ok) throw new Error(`알림 웹훅 오류: HTTP ${response.status}`);
      }
    } catch (error) {
      await recordCafeCoffeeRunFailure(env.DB, controller.scheduledTime ?? Date.now(), error.message);
      console.error('cafe-coffee-daily-draft-failed', error);
      throw error;
    }
  },
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: corsHeaders(request) });
    if (!env.DB) return json({ error: 'D1 binding DB is not configured.' }, 500, request);
    const url = new URL(request.url);
    const protectedHosts = (env.ACCESS_PROTECTED_HOSTS || '').split(',').map((host) => host.trim().toLowerCase()).filter(Boolean);
    if (!protectedHosts.includes(url.hostname.toLowerCase())) {
      if (request.method === 'GET' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1') && (url.pathname === '/' || url.pathname === '/index.html')) {
        const [seriesResult, postResult, blogResult] = await Promise.all([
          env.DB.prepare(
            `SELECT s.id, s.title, s.min_posts AS minPosts, s.max_posts AS maxPosts,
                    s.status, s.created_at AS createdAt, COUNT(p.id) AS partCount
             FROM post_series s LEFT JOIN posts p ON p.series_id=s.id
             GROUP BY s.id ORDER BY s.created_at DESC LIMIT 100`,
          ).all(),
          env.DB.prepare(
            `SELECT id, text, series_id AS seriesId, part_number AS partNumber,
                    status, scheduled_at AS scheduledAt, created_at AS createdAt,
                    updated_at AS updatedAt, published_at AS publishedAt, error
             FROM posts ORDER BY created_at DESC LIMIT 200`,
          ).all(),
          env.DB.prepare(
            `SELECT id, title, body, status, scheduled_at AS scheduledAt,
                    ready_at AS readyAt, created_at AS createdAt, updated_at AS updatedAt
             FROM naver_blog_drafts ORDER BY COALESCE(scheduled_at, created_at) DESC LIMIT 100`,
          ).all(),
        ]);
        const series = await hydrateSeriesTags(env.DB, seriesResult.results ?? []);
        const posts = await hydratePostTags(env.DB, postResult.results ?? []);
        return new Response(POSTS_PAGE({ series, posts, blogDrafts: blogResult.results ?? [] }), {
          headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store' },
        });
      }
      return new Response('Private drafts are available only through the Cloudflare Access protected hostname.', {
        status: 403,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
      });
    }

    if (protectedHosts.includes(url.hostname.toLowerCase()) && request.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const seriesResult = await env.DB.prepare(
        `SELECT s.id, s.title, s.min_posts AS minPosts, s.max_posts AS maxPosts,
                s.status, s.created_at AS createdAt, COUNT(p.id) AS partCount
         FROM post_series s LEFT JOIN posts p ON p.series_id=s.id
         GROUP BY s.id ORDER BY s.created_at DESC LIMIT 100`,
      ).all();
      const series = await hydrateSeriesTags(env.DB, seriesResult.results ?? []);
      const postResult = await env.DB.prepare(
        `SELECT id, text, series_id AS seriesId, part_number AS partNumber,
                status, scheduled_at AS scheduledAt, created_at AS createdAt,
                updated_at AS updatedAt, published_at AS publishedAt, error
         FROM posts ORDER BY created_at DESC LIMIT 200`,
      ).all();
      const posts = await hydratePostTags(env.DB, postResult.results ?? []);
      const blogResult = await env.DB.prepare(
        `SELECT id, title, body, status, scheduled_at AS scheduledAt,
                ready_at AS readyAt, created_at AS createdAt, updated_at AS updatedAt
         FROM naver_blog_drafts ORDER BY COALESCE(scheduled_at, created_at) DESC LIMIT 100`,
      ).all();
      const runResult = await env.DB.prepare(
        `SELECT run_date_kst AS runDate, status, draft_id AS draftId,
                keywords_json AS keywordsJson, source_count AS sourceCount,
                created_at AS createdAt, error
         FROM cafe_coffee_generation_runs ORDER BY run_date_kst DESC LIMIT 30`,
      ).all();
      const page = POSTS_PAGE({
        series,
        posts,
        blogDrafts: blogResult.results ?? [],
        cafeCoffeeRuns: (runResult.results ?? []).map((run) => ({ ...run, keywords: JSON.parse(run.keywordsJson || '[]') })),
      });
      return new Response(page, {
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store' },
      });
    }

    if (protectedHosts.includes(url.hostname.toLowerCase()) && request.method === 'POST' && url.pathname === '/api/naver-blog/drafts') {
      let body;
      try { body = await request.json(); } catch { return json({ error: '요청 본문은 JSON이어야 합니다.' }, 400, request); }
      if (typeof body.title !== 'string' || !body.title.trim()) return json({ error: '블로그 제목을 입력하세요.' }, 400, request);
      if (typeof body.body !== 'string' || !body.body.trim()) return json({ error: '블로그 본문을 입력하세요.' }, 400, request);
      let scheduledAt = null;
      if (body.scheduledAt != null && body.scheduledAt !== '') {
        const date = new Date(body.scheduledAt);
        if (!Number.isFinite(date.getTime())) return json({ error: '예약 시각은 유효한 ISO 날짜 형식이어야 합니다.' }, 400, request);
        scheduledAt = date.toISOString();
      }
      const now = new Date().toISOString();
      const draft = {
        id: randomUUID(), title: body.title.trim(), body: body.body.trim(),
        status: scheduledAt ? 'scheduled' : 'draft', scheduledAt, createdAt: now, updatedAt: now,
      };
      await env.DB.prepare(
        `INSERT INTO naver_blog_drafts (id, title, body, status, scheduled_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(draft.id, draft.title, draft.body, draft.status, draft.scheduledAt, draft.createdAt, draft.updatedAt).run();
      return json({ draft }, 201, request);
    }

    if (protectedHosts.includes(url.hostname.toLowerCase()) && request.method === 'GET' && url.pathname === '/api/naver-blog/drafts') {
      const result = await env.DB.prepare(
        `SELECT id, title, body, status, scheduled_at AS scheduledAt,
                ready_at AS readyAt, published_at AS publishedAt, naver_post_url AS naverPostUrl,
                created_at AS createdAt, updated_at AS updatedAt, error
         FROM naver_blog_drafts ORDER BY COALESCE(scheduled_at, created_at) DESC LIMIT 200`,
      ).all();
      return protectedJson({ drafts: result.results ?? [] }, 200, request, env);
    }

    if (protectedHosts.includes(url.hostname.toLowerCase()) && request.method === 'GET' && url.pathname === '/api/cafe-coffee/runs') {
      const result = await env.DB.prepare(
        `SELECT run_date_kst AS runDate, status, draft_id AS draftId,
                keywords_json AS keywordsJson, source_count AS sourceCount,
                created_at AS createdAt, completed_at AS completedAt, error
         FROM cafe_coffee_generation_runs ORDER BY run_date_kst DESC LIMIT 30`,
      ).all();
      return protectedJson({ runs: (result.results ?? []).map((run) => ({ ...run, keywords: JSON.parse(run.keywordsJson || '[]') })) }, 200, request, env);
    }

    if (protectedHosts.includes(url.hostname.toLowerCase()) && request.method === 'GET' && url.pathname === '/api/cafe-coffee/sources') {
      const runDate = url.searchParams.get('date') || kstDateKey(Date.now());
      const result = await env.DB.prepare(
        `SELECT s.id, s.run_date_kst AS runDate, t.keyword, s.source_type AS sourceType,
                s.title, s.url, s.snippet, s.published_at AS publishedAt,
                s.trend_ratio AS trendRatio, s.fetched_at AS fetchedAt
         FROM cafe_coffee_sources s JOIN cafe_coffee_topics t ON t.id=s.topic_id
         WHERE s.run_date_kst=? ORDER BY s.trend_ratio DESC, s.published_at DESC LIMIT 100`,
      ).bind(runDate).all();
      return protectedJson({ date: runDate, sources: result.results ?? [] }, 200, request, env);
    }

    if (protectedHosts.includes(url.hostname.toLowerCase()) && request.method === 'POST' && url.pathname === '/api/cafe-coffee/run') {
      const timestamp = Number(url.searchParams.get('timestamp'));
      const result = await runCafeCoffeeDaily(env.DB, env, Number.isFinite(timestamp) && timestamp > 0 ? timestamp : Date.now());
      return protectedJson({ ...result, note: '생성 결과는 출처가 포함된 검토용 초안이며 자동 공개하지 않습니다.' }, 200, request, env);
    }

    if (protectedHosts.includes(url.hostname.toLowerCase()) && request.method === 'GET' && url.pathname === '/api/posts') {
      const result = await env.DB.prepare(
        `SELECT id, text, series_id AS seriesId, part_number AS partNumber,
                status, scheduled_at AS scheduledAt, created_at AS createdAt,
                updated_at AS updatedAt, published_at AS publishedAt,
                threads_media_id AS threadsMediaId, error
         FROM posts ORDER BY created_at DESC LIMIT 200`,
      ).all();
      return json({ posts: await hydratePostTags(env.DB, result.results ?? []) }, 200, request);
    }

    if (protectedHosts.includes(url.hostname.toLowerCase()) && request.method === 'POST' && url.pathname === '/api/posts') {
      let body;
      try { body = await request.json(); } catch { return json({ error: '요청 본문은 JSON이어야 합니다.' }, 400, request); }
      const validationError = validateText(body.text);
      if (validationError) return json({ error: validationError }, 400, request);
      const tagResult = normalizeTags(body.tags);
      if (tagResult.error) return json({ error: tagResult.error }, 400, request);
      if (body.seriesId != null || body.partNumber != null || body.partCount != null) {
        return json({ error: '연속글은 POST /api/series/{seriesId}/parts로 저장하세요.' }, 400, request);
      }
      const schedule = validateSchedule(body.scheduledAt);
      if (schedule.error) return json({ error: schedule.error }, 400, request);
      const now = new Date().toISOString();
      const post = {
        id: randomUUID(), text: body.text, tags: tagResult.tags,
        status: schedule.value ? 'scheduled' : 'draft', scheduledAt: schedule.value,
        createdAt: now, updatedAt: now,
      };
      await env.DB.prepare(
        `INSERT INTO posts (id, text, status, scheduled_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(post.id, post.text, post.status, post.scheduledAt, post.createdAt, post.updatedAt).run();
      await linkTags(env.DB, 'posts', post.id, post.tags);
      return json({ post }, 201, request);
    }

    if (protectedHosts.includes(url.hostname.toLowerCase()) && request.method === 'POST' && url.pathname === '/api/series') {
      let body;
      try { body = await request.json(); } catch { return json({ error: '요청 본문은 JSON이어야 합니다.' }, 400, request); }
      if (typeof body.title !== 'string' || !body.title.trim()) return json({ error: '연속글 제목을 입력하세요.' }, 400, request);
      const limits = validateSeriesLimits(body.minPosts, body.maxPosts);
      if (limits.error) return json({ error: limits.error }, 400, request);
      const tags = normalizeTags(body.tags);
      if (tags.error) return json({ error: tags.error }, 400, request);
      const schedule = validateSchedule(body.scheduledAt);
      if (schedule.error) return json({ error: schedule.error }, 400, request);
      const now = new Date().toISOString();
      const series = {
        id: randomUUID(), title: body.title.trim(), tags: tags.tags,
        minPosts: limits.min, maxPosts: limits.max,
        status: schedule.value ? 'scheduled' : 'draft', scheduledAt: schedule.value,
        createdAt: now, updatedAt: now,
      };
      await env.DB.prepare(
        `INSERT INTO post_series (id, title, min_posts, max_posts, status, scheduled_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(series.id, series.title, series.minPosts, series.maxPosts, series.status,
        series.scheduledAt, series.createdAt, series.updatedAt).run();
      await linkTags(env.DB, 'series', series.id, series.tags);
      return json({ series }, 201, request);
    }

    if (protectedHosts.includes(url.hostname.toLowerCase()) && request.method === 'GET' && url.pathname === '/api/series') {
      const result = await env.DB.prepare(
        `SELECT s.id, s.title, s.min_posts AS minPosts, s.max_posts AS maxPosts,
                s.status, s.scheduled_at AS scheduledAt, s.created_at AS createdAt,
                s.updated_at AS updatedAt, s.published_at AS publishedAt, s.error,
                COUNT(p.id) AS partCount
         FROM post_series s LEFT JOIN posts p ON p.series_id = s.id
         GROUP BY s.id ORDER BY s.created_at DESC LIMIT 200`,
      ).all();
      return json({ series: await hydrateSeriesTags(env.DB, result.results ?? []) }, 200, request);
    }

    const seriesMatch = url.pathname.match(/^\/api\/series\/([^/]+)$/);
    if (protectedHosts.includes(url.hostname.toLowerCase()) && request.method === 'GET' && seriesMatch) {
      const seriesId = decodeURIComponent(seriesMatch[1]);
      const seriesRow = await env.DB.prepare(
        `SELECT id, title, min_posts AS minPosts, max_posts AS maxPosts, status,
                scheduled_at AS scheduledAt, created_at AS createdAt,
                updated_at AS updatedAt, published_at AS publishedAt, error
         FROM post_series WHERE id = ?`,
      ).bind(seriesId).first();
      if (!seriesRow) return json({ error: '연속글 시리즈를 찾을 수 없습니다.' }, 404, request);
      const series = { ...seriesRow, tags: await getTags(env.DB, 'series', seriesId) };
      const result = await env.DB.prepare(
        `SELECT id, text, status, scheduled_at AS scheduledAt, created_at AS createdAt,
                updated_at AS updatedAt, published_at AS publishedAt,
                threads_media_id AS threadsMediaId, error, part_number AS partNumber
         FROM posts WHERE series_id = ? ORDER BY part_number`,
      ).bind(seriesId).all();
      const parts = await hydratePostTags(env.DB, result.results ?? []);
      const actualCount = parts.length;
      return json({
        series: { ...series, actualCount },
        parts: parts.map((part) => ({
          ...part,
          partCount: actualCount || null,
          displayLabel: `${part.partNumber}/${actualCount || '?'}`,
        })),
      }, 200, request);
    }

    const partMatch = url.pathname.match(/^\/api\/series\/([^/]+)\/parts$/);
    if (protectedHosts.includes(url.hostname.toLowerCase()) && request.method === 'POST' && partMatch) {
      let body;
      try { body = await request.json(); } catch { return json({ error: '요청 본문은 JSON이어야 합니다.' }, 400, request); }
      const textError = validateText(body.text);
      if (textError) return json({ error: textError }, 400, request);
      const partNumber = body.partNumber;
      if (!Number.isInteger(partNumber) || partNumber < 1) return json({ error: 'partNumber는 1 이상의 정수여야 합니다.' }, 400, request);
      const seriesId = decodeURIComponent(partMatch[1]);
      const series = await env.DB.prepare(
        'SELECT id, min_posts AS minPosts, max_posts AS maxPosts FROM post_series WHERE id = ?',
      ).bind(seriesId).first();
      if (!series) return json({ error: '연속글 시리즈를 찾을 수 없습니다.' }, 404, request);
      if (partNumber > series.maxPosts) return json({ error: `partNumber는 최대 ${series.maxPosts} 이하여야 합니다.` }, 400, request);
      const inheritedTags = body.tags == null ? await getTags(env.DB, 'series', series.id) : body.tags;
      const tags = normalizeTags(inheritedTags);
      if (tags.error) return json({ error: tags.error }, 400, request);
      const now = new Date().toISOString();
      const post = {
        id: randomUUID(), text: body.text, tags: tags.tags, seriesId: series.id,
        partNumber, status: 'draft', createdAt: now, updatedAt: now,
      };
      try {
        await env.DB.prepare(
          `INSERT INTO posts (id, text, series_id, part_number, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).bind(post.id, post.text, post.seriesId, post.partNumber, post.status, post.createdAt, post.updatedAt).run();
      } catch (error) {
        if (String(error.message).includes('UNIQUE constraint failed')) {
          return json({ error: `이 시리즈의 ${partNumber}번 글은 이미 존재합니다.` }, 409, request);
        }
        throw error;
      }
      await linkTags(env.DB, 'posts', post.id, post.tags);
      return json({ post: { ...post, partCount: null, displayLabel: `${partNumber}/?` } }, 201, request);
    }

    return json({ error: 'Not found' }, 404, request);
  },
};