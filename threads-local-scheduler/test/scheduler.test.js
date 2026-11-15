import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { addPost, readPosts, writePosts } from '../src/store.js';
import { publishDuePosts } from '../src/scheduler.js';

test('publishes due items and records results, leaving future items queued', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'threads-scheduler-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'posts.json');
  const due = await addPost({ text: 'due' }, file);
  const future = await addPost({ text: 'future' }, file);
  const posts = await readPosts(file);
  posts[0].status = 'scheduled';
  posts[0].scheduledAt = '2025-01-01T00:00:00.000Z';
  posts[1].status = 'scheduled';
  posts[1].scheduledAt = '2099-01-01T00:00:00.000Z';
  await writePosts(posts, file);
  const result = await publishDuePosts({
    filePath: file,
    now: new Date('2026-01-01T00:00:00.000Z'),
    api: { publishText: async () => ({ mediaId: 'posted-id' }) },
  });
  assert.equal(result.find((item) => item.id === due.id).status, 'published');
  assert.equal(result.find((item) => item.id === due.id).threadsMediaId, 'posted-id');
  assert.equal(result.find((item) => item.id === future.id).status, 'scheduled');
});

test('stores failure reason without stopping the scheduler loop', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'threads-scheduler-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'posts.json');
  const post = await addPost({ text: 'failure' }, file);
  const posts = await readPosts(file);
  posts[0].status = 'scheduled';
  posts[0].scheduledAt = '2025-01-01T00:00:00.000Z';
  await writePosts(posts, file);
  const result = await publishDuePosts({
    filePath: file,
    now: new Date('2026-01-01T00:00:00.000Z'),
    api: { publishText: async () => { throw new Error('temporary API error'); } },
  });
  assert.equal(result[0].id, post.id);
  assert.equal(result[0].status, 'failed');
  assert.match(result[0].error, /temporary API error/);
});