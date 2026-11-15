import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { addPost, readPosts, validateText } from '../src/store.js';

test('adds and reads a draft post in local JSON storage', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'threads-scheduler-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'posts.json');
  const post = await addPost({ text: '안녕하세요, Threads!' }, file);
  assert.equal(post.status, 'draft');
  assert.deepEqual(await readPosts(file), [post]);
});

test('validates the official UTF-8 byte limit', () => {
  assert.equal(validateText('a'.repeat(500)), 'a'.repeat(500));
  assert.throws(() => validateText('가'.repeat(167)), /500바이트/);
  assert.throws(() => validateText('  '), /문구를 입력/);
});

test('rejects invalid or past scheduled times', async () => {
  await assert.rejects(addPost({ text: 'later', scheduledAt: 'not-a-date' }), /ISO 날짜/);
  await assert.rejects(addPost({ text: 'later', scheduledAt: '2000-01-01T00:00:00Z' }), /현재 시각보다 뒤/);
});