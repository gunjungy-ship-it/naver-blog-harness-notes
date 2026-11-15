import { randomUUID } from 'node:crypto';

export function kstDateKey(timestampMs) {
  return new Date(timestampMs + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

const TOPIC_GROUPS = [
  { groupName: '천안 카페', keywords: ['천안 카페', '불당동 카페'] },
  { groupName: '커피 신메뉴', keywords: ['커피 신메뉴', '카페 신메뉴'] },
  { groupName: '라떼 메뉴', keywords: ['블론드 블랙 글레이즈드 라떼', '스타벅스 라떼 신메뉴'] },
];

const seedTopics = [
  '천안 카페', '불당동 카페', '천안 커피',
  '블론드 블랙 글레이즈드 라떼', '카페 신메뉴', '커피 신메뉴',
];

function cleanText(value = '') {
  return value.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').trim();
}

async function naverGet(kind, keyword, env, fetchImpl) {
  const url = new URL(`https://openapi.naver.com/v1/search/${kind}.json`);
  url.searchParams.set('query', keyword);
  url.searchParams.set('display', '10');
  url.searchParams.set('sort', 'date');
  const response = await fetchImpl(url, {
    headers: {
      'X-Naver-Client-Id': env.NAVER_CLIENT_ID,
      'X-Naver-Client-Secret': env.NAVER_CLIENT_SECRET,
    },
  });
  if (!response.ok) throw new Error(`Naver ${kind} Search API HTTP ${response.status}`);
  return response.json();
}

async function naverTrend(env, fromDate, toDate, fetchImpl) {
  const response = await fetchImpl('https://openapi.naver.com/v1/datalab/search', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'X-Naver-Client-Id': env.NAVER_CLIENT_ID,
      'X-Naver-Client-Secret': env.NAVER_CLIENT_SECRET,
    },
    body: JSON.stringify({ startDate: fromDate, endDate: toDate, timeUnit: 'date', keywordGroups: TOPIC_GROUPS }),
  });
  if (!response.ok) throw new Error(`Naver DataLab API HTTP ${response.status}`);
  return response.json();
}

async function recordRun(db, { date, status, now, keywords = TOPIC_GROUPS, error = null, draftId = null, sourceCount = 0 }) {
  await db.prepare(
    `INSERT INTO cafe_coffee_generation_runs
       (run_date_kst, status, draft_id, keywords_json, source_count, created_at, completed_at, error)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(run_date_kst) DO UPDATE SET
       status=excluded.status, draft_id=excluded.draft_id,
       keywords_json=excluded.keywords_json, source_count=excluded.source_count,
       completed_at=excluded.completed_at, error=excluded.error`,
  ).bind(date, status, draftId, JSON.stringify(keywords), sourceCount, now, now, error).run();
}

export async function generateCafeCoffeeDailyDraft(db, env, timestampMs = Date.now(), fetchImpl = fetch) {
  const runDate = kstDateKey(timestampMs);
  const now = new Date(timestampMs).toISOString();
  const previous = await db.prepare(
    'SELECT status, draft_id AS draftId FROM cafe_coffee_generation_runs WHERE run_date_kst = ?',
  ).bind(runDate).first();
  if (previous && ['generated', 'no_sources'].includes(previous.status)) {
    return { runDate, status: previous.status, draftId: previous.draftId, duplicate: true };
  }

  if (!env.NAVER_CLIENT_ID || !env.NAVER_CLIENT_SECRET) {
    await recordRun(db, { date: runDate, status: 'needs_credentials', now, error: '네이버 검색 API 인증 키가 설정되지 않았습니다.' });
    return { runDate, status: 'needs_credentials', draftId: null, duplicate: false };
  }

  try {
    const topicRows = await db.prepare('SELECT id, keyword FROM cafe_coffee_topics WHERE enabled=1 ORDER BY id').all();
    let topics = topicRows.results ?? [];
    if (!topics.length) {
      for (const keyword of seedTopics) {
        await db.prepare('INSERT INTO cafe_coffee_topics (keyword, enabled, created_at) VALUES (?, 1, ?) ON CONFLICT(keyword) DO NOTHING').bind(keyword, now).run();
      }
      topics = (await db.prepare('SELECT id, keyword FROM cafe_coffee_topics WHERE enabled=1 ORDER BY id').all()).results ?? [];
    }

    const fromDate = new Date(timestampMs - 29 * 86_400_000).toISOString().slice(0, 10);
    const toDate = new Date(timestampMs - 86_400_000).toISOString().slice(0, 10);
    const trend = await naverTrend(env, fromDate, toDate, fetchImpl);
    const trendByKeyword = new Map();
    for (const group of trend.results ?? []) {
      const ratio = group.data?.at(-1)?.ratio ?? 0;
      for (const keyword of group.keywords ?? []) trendByKeyword.set(keyword, Math.max(trendByKeyword.get(keyword) ?? 0, ratio));
    }

    const sources = [];
    for (const topic of topics) {
      for (const kind of ['blog', 'news']) {
        const data = await naverGet(kind, topic.keyword, env, fetchImpl);
        for (const item of data.items ?? []) {
          sources.push({
            topicId: topic.id,
            sourceType: kind === 'blog' ? 'blog_search' : 'news_search',
            title: cleanText(item.title),
            url: item.link || item.originallink,
            snippet: cleanText(item.description),
            publishedAt: item.postdate
              ? `${item.postdate.slice(0, 4)}-${item.postdate.slice(4, 6)}-${item.postdate.slice(6, 8)}`
              : item.pubDate ?? null,
            trendRatio: trendByKeyword.get(topic.keyword) ?? null,
          });
        }
      }
    }

    if (!sources.length) {
      await recordRun(db, { date: runDate, status: 'no_sources', now, keywords: topics.map((topic) => topic.keyword) });
      return { runDate, status: 'no_sources', draftId: null, duplicate: false };
    }

    for (const source of sources) {
      await db.prepare(
        `INSERT INTO cafe_coffee_sources (run_date_kst, topic_id, source_type, title, url, snippet, published_at, trend_ratio, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(run_date_kst, topic_id, source_type, url) DO NOTHING`,
      ).bind(runDate, source.topicId, source.sourceType, source.title, source.url, source.snippet, source.publishedAt, source.trendRatio, now).run();
    }

    const selected = [...sources].sort((a, b) => (b.trendRatio ?? 0) - (a.trendRatio ?? 0)).slice(0, 5);
    const title = `오늘의 카페·커피 트렌드: ${topics[0]?.keyword ?? '카페와 커피'} 소식`;
    const body = [
      '오늘은 네이버 검색 자료를 바탕으로 카페와 커피 관련 소식을 정리했습니다.',
      '',
      `검색어 관심도 참고: ${fromDate}부터 ${toDate}까지의 네이버 데이터랩 통합검색 추이입니다. 검색 관심 지표이며 실제 판매량이나 방문자 수를 뜻하지 않습니다.`,
      '',
      '최근 검색 결과에서 살펴볼 이야기',
      ...selected.map((source, index) => `${index + 1}. ${source.title}\n${source.snippet}\n출처: ${source.url}`),
      '',
      '※ 검색 결과를 요약한 초안입니다. 원문과 사실을 검토하고, 실제 방문·시음 경험이 필요한 내용은 직접 확인한 뒤 게시해 주세요.',
      '',
      '#카페 #커피 #카페투어 #커피신메뉴 #천안카페',
    ].join('\n');
    const draftId = randomUUID();
    await db.prepare(
      `INSERT INTO naver_blog_drafts (id, title, body, status, created_at, updated_at) VALUES (?, ?, ?, 'draft', ?, ?)`,
    ).bind(draftId, title, body, now, now).run();
    await recordRun(db, { date: runDate, status: 'generated', now, keywords: topics.map((topic) => topic.keyword), draftId, sourceCount: sources.length });
    return { runDate, status: 'generated', draftId, sourceCount: sources.length, duplicate: false };
  } catch (error) {
    await recordRun(db, { date: runDate, status: 'failed', now, error: String(error.message).slice(0, 500) });
    throw error;
  }
}

export async function recordCafeCoffeeRunFailure(db, timestampMs, message) {
  const runDate = kstDateKey(timestampMs);
  const now = new Date(timestampMs).toISOString();
  await recordRun(db, { date: runDate, status: 'failed', now, error: String(message).slice(0, 500) });
}

export async function runCafeCoffeeDaily(db, env, timestampMs = Date.now()) {
  return generateCafeCoffeeDailyDraft(db, env, timestampMs);
}
