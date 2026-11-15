import test from 'node:test';
import assert from 'node:assert/strict';
import { POSTS_PAGE } from '../src/posts-page.js';

test('renders blog and thread drafts without executing markup from content', () => {
  const html = POSTS_PAGE({
    blogDrafts: [{ title: '<script>alert(1)</script>', body: '커피 & 차', status: 'draft' }],
    series: [{ id: 'series-1', title: '연속글', status: 'draft', tags: ['AI Threads'] }],
    posts: [{ seriesId: 'series-1', partNumber: 1, text: '<img src=x onerror=alert(1)>', tags: [] }],
  });
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /커피 &amp; 차/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /1\/1/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.doesNotMatch(html, /fetch\(/);
});

test('renders an empty state when no drafts exist', () => {
  assert.match(POSTS_PAGE(), /저장된 초안이 없습니다/);
});