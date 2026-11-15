import test from 'node:test';
import assert from 'node:assert/strict';
import { ThreadsApi } from '../src/threads-api.js';

test('publishes text using create-container then publish API calls', async () => {
  const calls = [];
  const api = new ThreadsApi({
    userId: 'user-123',
    accessToken: 'secret-token',
    fetchImpl: async (url, options) => {
      calls.push({ url, options, body: new URLSearchParams(options.body) });
      return new Response(JSON.stringify(calls.length === 1 ? { id: 'container-1' } : { id: 'media-1' }), { status: 200 });
    },
  });

  assert.deepEqual(await api.publishText('hello'), { containerId: 'container-1', mediaId: 'media-1' });
  assert.equal(calls[0].url, 'https://graph.threads.com/v1.0/user-123/threads');
  assert.equal(calls[0].body.get('media_type'), 'TEXT');
  assert.equal(calls[0].body.get('text'), 'hello');
  assert.equal(calls[1].url, 'https://graph.threads.com/v1.0/user-123/threads_publish');
  assert.equal(calls[1].body.get('creation_id'), 'container-1');
  assert.equal(calls[1].body.get('access_token'), 'secret-token');
});

test('reports missing credentials and API errors', async () => {
  assert.throws(() => new ThreadsApi({ userId: '123', accessToken: '' }), /THREADS_ACCESS_TOKEN/);
  const api = new ThreadsApi({
    userId: '123', accessToken: 'token',
    fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'permission denied' } }), { status: 400 }),
  });
  await assert.rejects(api.publishText('hi'), /permission denied/);
});