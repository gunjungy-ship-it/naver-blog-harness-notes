import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export function defaultDataFile() {
  return process.env.THREADS_DATA_FILE
    ? path.resolve(process.env.THREADS_DATA_FILE)
    : path.resolve('.threads-data', 'posts.json');
}

export async function readPosts(filePath = defaultDataFile()) {
  try {
    const raw = await readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('게시물 데이터 파일은 배열이어야 합니다.');
    return parsed;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

export async function writePosts(posts, filePath = defaultDataFile()) {
  const directory = path.dirname(filePath);
  await mkdir(directory, { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(posts, null, 2)}\n`, 'utf8');
  await rename(temporaryPath, filePath);
}

export async function addPost({ text, scheduledAt = null }, filePath = defaultDataFile()) {
  const validatedText = validateText(text);
  const validatedScheduledAt = scheduledAt ? validateScheduledAt(scheduledAt) : null;
  const post = {
    id: randomUUID(),
    text: validatedText,
    scheduledAt: validatedScheduledAt,
    status: validatedScheduledAt ? 'scheduled' : 'draft',
    createdAt: new Date().toISOString(),
    publishedAt: null,
    threadsMediaId: null,
    error: null,
  };
  const posts = await readPosts(filePath);
  posts.push(post);
  await writePosts(posts, filePath);
  return post;
}

export function validateText(text) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('게시글 문구를 입력하세요.');
  }
  // Threads measures its documented 500-character limit in UTF-8 bytes.
  if (Buffer.byteLength(text, 'utf8') > 500) {
    throw new Error(`게시글은 UTF-8 기준 500바이트 이하여야 합니다. 현재 ${Buffer.byteLength(text, 'utf8')}바이트입니다.`);
  }
  return text;
}

export function validateScheduledAt(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new Error('예약 시각을 ISO 날짜 형식으로 입력하세요. 예: 2026-12-01T09:00:00+09:00');
  }
  if (date.getTime() <= Date.now()) {
    throw new Error('예약 시각은 현재 시각보다 뒤여야 합니다.');
  }
  return date.toISOString();
}