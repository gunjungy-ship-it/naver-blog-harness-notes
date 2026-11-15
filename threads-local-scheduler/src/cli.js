#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { addPost, defaultDataFile, readPosts, writePosts } from './store.js';
import { createThreadsApiFromEnv } from './threads-api.js';
import { publishDuePosts, runScheduler } from './scheduler.js';

const [command, ...args] = process.argv.slice(2);
const filePath = defaultDataFile();

function usage() {
  console.log(`Threads 로컬 게시 예약 도구

사용법:
  npm start -- add [--at <ISO-8601>]   게시글 초안 또는 예약 추가
  npm start -- list                    게시글 목록 보기
  npm start -- publish <id>            초안 즉시 게시
  npm start -- retry <id>              실패한 게시 재시도 예약
  npm start -- run                     예약 게시 감시 (30초마다 확인)

예시:
  npm start -- add --at 2026-12-01T09:00:00+09:00
  npm start -- publish <게시글-ID>
`);
}

async function getTextFromPrompt() {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    return await rl.question('게시글 문구: ');
  } finally {
    rl.close();
  }
}

async function add() {
  let scheduledAt = null;
  const atIndex = args.indexOf('--at');
  if (atIndex !== -1) {
    scheduledAt = args[atIndex + 1];
    if (!scheduledAt) throw new Error('--at 뒤에 ISO-8601 예약 시각을 입력하세요.');
  }
  const text = await getTextFromPrompt();
  const post = await addPost({ text, scheduledAt }, filePath);
  console.log(`저장 완료: ${post.id} (${post.status}${post.scheduledAt ? `, ${post.scheduledAt}` : ''})`);
}

async function list() {
  const posts = await readPosts(filePath);
  if (!posts.length) return console.log('저장된 게시글이 없습니다.');
  for (const post of posts) {
    console.log(`\n${post.id} [${post.status}]${post.scheduledAt ? ` 예약: ${post.scheduledAt}` : ''}`);
    console.log(`  ${post.text.replaceAll('\n', '\n  ')}`);
    if (post.threadsMediaId) console.log(`  Threads 게시물 ID: ${post.threadsMediaId}`);
    if (post.error) console.log(`  오류: ${post.error}`);
  }
}

async function publishById(id, allowedStatuses) {
  const api = createThreadsApiFromEnv();
  const posts = await readPosts(filePath);
  const post = posts.find((item) => item.id === id);
  if (!post) throw new Error(`게시글 ID를 찾을 수 없습니다: ${id}`);
  if (!allowedStatuses.includes(post.status)) {
    throw new Error(`현재 상태(${post.status})에서는 게시할 수 없습니다. 허용 상태: ${allowedStatuses.join(', ')}`);
  }
  post.status = 'publishing';
  post.error = null;
  await writePosts(posts, filePath);
  try {
    const result = await api.publishText(post.text);
    post.status = 'published';
    post.publishedAt = new Date().toISOString();
    post.threadsMediaId = result.mediaId;
    await writePosts(posts, filePath);
    console.log(`게시 완료. Threads 게시물 ID: ${result.mediaId}`);
  } catch (error) {
    post.status = 'failed';
    post.error = error.message;
    await writePosts(posts, filePath);
    throw error;
  }
}

async function retry(id) {
  const posts = await readPosts(filePath);
  const post = posts.find((item) => item.id === id);
  if (!post) throw new Error(`게시글 ID를 찾을 수 없습니다: ${id}`);
  if (post.status !== 'failed') throw new Error(`실패한 게시글만 재시도할 수 있습니다. 현재 상태: ${post.status}`);
  post.status = 'scheduled';
  post.scheduledAt = new Date().toISOString();
  post.error = null;
  await writePosts(posts, filePath);
  console.log('즉시 재시도 대상으로 예약했습니다. "run"을 실행하면 게시를 시도합니다.');
}

async function run() {
  const api = createThreadsApiFromEnv();
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  process.once('SIGTERM', () => controller.abort());
  console.log('예약 게시 감시 중입니다. 종료하려면 Ctrl+C를 누르세요.');
  await runScheduler({
    api,
    filePath,
    signal: controller.signal,
    onResult: ({ post, ok }) => console.log(`${ok ? '게시 완료' : '게시 실패'}: ${post.id}${ok ? '' : ` — ${post.error}`}`),
  });
  console.log('감시를 종료했습니다.');
}

try {
  switch (command) {
    case 'add': await add(); break;
    case 'list': await list(); break;
    case 'publish':
      if (!args[0]) throw new Error('게시글 ID를 입력하세요.');
      await publishById(args[0], ['draft']);
      break;
    case 'retry':
      if (!args[0]) throw new Error('게시글 ID를 입력하세요.');
      await retry(args[0]);
      break;
    case 'run': await run(); break;
    case 'help':
    case '--help':
    case undefined: usage(); break;
    default: usage(); throw new Error(`알 수 없는 명령: ${command}`);
  }
} catch (error) {
  console.error(`오류: ${error.message}`);
  process.exitCode = 1;
}