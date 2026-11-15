import { readPosts, writePosts } from './store.js';

export async function publishDuePosts({ api, filePath, now = new Date(), onResult = () => {} }) {
  const posts = await readPosts(filePath);
  let changed = false;

  for (const post of posts) {
    if (post.status !== 'scheduled' || !post.scheduledAt || new Date(post.scheduledAt) > now) continue;
    // Claim before the network call, so a restart will not accidentally republish it.
    post.status = 'publishing';
    post.error = null;
    changed = true;
    await writePosts(posts, filePath);

    try {
      const result = await api.publishText(post.text);
      post.status = 'published';
      post.publishedAt = new Date().toISOString();
      post.threadsMediaId = result.mediaId;
      post.error = null;
      onResult({ post, ok: true });
    } catch (error) {
      post.status = 'failed';
      post.error = error.message;
      onResult({ post, ok: false });
    }
    await writePosts(posts, filePath);
  }
  return posts;
}

export async function runScheduler({ api, filePath, intervalMs = 30_000, signal, onResult }) {
  const tick = async () => publishDuePosts({ api, filePath, onResult });
  await tick();
  while (!signal?.aborted) {
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, intervalMs);
      timer.unref?.();
      signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
    });
    if (!signal?.aborted) await tick();
  }
}