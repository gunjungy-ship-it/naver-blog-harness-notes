const DEFAULT_API_BASE_URL = 'https://graph.threads.com/v1.0';

export class ThreadsApi {
  constructor({ userId, accessToken, baseUrl = DEFAULT_API_BASE_URL, fetchImpl = fetch }) {
    if (!userId) throw new Error('THREADS_USER_ID 환경변수가 필요합니다.');
    if (!accessToken) throw new Error('THREADS_ACCESS_TOKEN 환경변수가 필요합니다.');
    this.userId = userId;
    this.accessToken = accessToken;
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.fetchImpl = fetchImpl;
  }

  async publishText(text) {
    const container = await this.request(`/${encodeURIComponent(this.userId)}/threads`, {
      media_type: 'TEXT',
      text,
    });
    if (!container.id) throw new Error('Threads API가 미디어 컨테이너 ID를 반환하지 않았습니다.');

    const published = await this.request(`/${encodeURIComponent(this.userId)}/threads_publish`, {
      creation_id: container.id,
    });
    if (!published.id) throw new Error('Threads API가 게시물 ID를 반환하지 않았습니다.');
    return { containerId: container.id, mediaId: published.id };
  }

  async request(endpoint, parameters) {
    const body = new URLSearchParams({ ...parameters, access_token: this.accessToken });
    const response = await this.fetchImpl(`${this.baseUrl}${endpoint}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
    });
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error(`Threads API가 JSON 응답을 반환하지 않았습니다. HTTP ${response.status}`);
    }
    if (!response.ok || payload.error) {
      const detail = payload.error?.message ?? JSON.stringify(payload);
      throw new Error(`Threads API 오류 (HTTP ${response.status}): ${detail}`);
    }
    return payload;
  }
}

export function createThreadsApiFromEnv(env = process.env) {
  return new ThreadsApi({
    userId: env.THREADS_USER_ID,
    accessToken: env.THREADS_ACCESS_TOKEN,
    baseUrl: env.THREADS_API_BASE_URL || DEFAULT_API_BASE_URL,
  });
}