import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchOnlinePlaylists, OnlinePlaylistError, ONLINE_PLAYLIST_CATEGORIES, publicPlaylistPicks } from './online-playlists';
import { playlistLink } from './playlist-import';

const row = (id: number | string = 123, name = '公开歌单') => ({ id, name, coverImgUrl: 'http://p1.music.126.net/test/cover.jpg', description: '听听<br>音乐 &amp; 生活', creator: { nickname: '收藏者' }, trackCount: 60, playCount: 12000 });
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const fetcher = (body: unknown) => (async () => response(body)) as typeof fetch;
const isError = (code: OnlinePlaylistError['code']) => (error: unknown) => error instanceof OnlinePlaylistError && error.code === code;

test('each Mac fallback category has public playlist links and artwork', () => {
  for (const category of ONLINE_PLAYLIST_CATEGORIES) {
    const picks = publicPlaylistPicks(category);
    assert.ok(picks.length >= 3);
    assert.equal(new Set(picks.map(item => item.id)).size, picks.length);
    for (const item of picks) {
      assert.deepEqual(playlistLink(item.url), { platform: 'wy', id: item.id });
      assert.equal(new URL(item.cover).protocol, 'https:');
      assert.ok(item.trackCount >= 0);
    }
  }
  assert.ok(publicPlaylistPicks('粤语经典').every(item => item.name.includes('粤语')));
});

test('real category and page parameters produce normalized metadata and an existing-import-compatible URL', async () => {
  const calls: { url: URL; init?: RequestInit }[] = [];
  const result = await fetchOnlinePlaylists({ category: '华语', page: 2, fetchImpl: (async (input, init) => {
    calls.push({ url: new URL(String(input)), init });
    return response({ code: 200, cat: '华语', total: 45, more: true, playlists: [row('123', '晚安 &amp; 好梦')] });
  }) as typeof fetch });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.origin, 'https://music.163.com'); assert.equal(calls[0].url.pathname, '/api/playlist/list');
  assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), { cat: '华语', order: 'hot', limit: '20', offset: '20', total: 'true' });
  assert.equal(calls[0].init?.credentials, 'omit'); assert.equal(calls[0].init?.redirect, 'error');
  assert.ok(calls[0].init?.signal); assert.equal(new Headers(calls[0].init?.headers).has('Cookie'), false);
  assert.equal(result.page, 2); assert.equal(result.pageSize, 20); assert.equal(result.total, 45); assert.equal(result.hasMore, true);
  assert.deepEqual(result.playlists[0], { id: '123', platform: 'wy', name: '晚安 & 好梦', cover: 'https://p1.music.126.net/test/cover.jpg', description: '听听 音乐 & 生活', creator: '收藏者', trackCount: 60, playCount: 12000, url: 'https://music.163.com/playlist?id=123' });
  assert.deepEqual(playlistLink(result.playlists[0].url), { platform: 'wy', id: '123' });
});

test('categories are requested independently and mismatched upstream categories are not relabeled', async () => {
  const queried: string[] = [];
  for (const category of ONLINE_PLAYLIST_CATEGORIES) {
    const result = await fetchOnlinePlaylists({ category, fetchImpl: (async input => {
      const params = new URL(String(input)).searchParams;
      const cat = (params.get('cat') || params.get('s'))!; queried.push(cat);
      if (cat === '粤语经典') return response({ code: 200, result: { playlistCount: 1, hasMore: false, playlists: [row(123, `${cat}歌单`)] } });
      return response({ code: 200, cat, total: 1, more: false, playlists: [row(123, `${cat}歌单`)] });
    }) as typeof fetch });
    assert.equal(result.playlists[0].name, `${category}歌单`); assert.equal(result.hasMore, false);
  }
  assert.deepEqual(queried, [...ONLINE_PLAYLIST_CATEGORIES]);
  await assert.rejects(fetchOnlinePlaylists({ category: '放松', fetchImpl: fetcher({ code: 200, cat: '全部', playlists: [row()] }) }), isError('response'));
});

test('Cantonese classics uses playlist keyword search and its own pagination totals, not an unsupported tag', async () => {
  const calls: URL[] = [];
  const fetchImpl = (async input => {
    const url = new URL(String(input)); calls.push(url);
    const offset = Number(url.searchParams.get('offset'));
    return response({ code: 200, result: { playlistCount: 21, hasMore: offset === 0, playlists: Array.from({ length: offset === 0 ? 20 : 1 }, (_, i) => row(offset + i + 1, '怀旧粤语经典老歌')) } });
  }) as typeof fetch;
  const first = await fetchOnlinePlaylists({ category: '粤语经典', fetchImpl });
  const last = await fetchOnlinePlaylists({ category: '粤语经典', page: 2, fetchImpl });
  assert.equal(calls[0].pathname, '/api/search/get');
  assert.deepEqual(Object.fromEntries(calls[0].searchParams), { s: '粤语经典', type: '1000', limit: '20', offset: '0' });
  assert.equal(calls[1].searchParams.get('offset'), '20');
  assert.equal(first.category, '粤语经典'); assert.equal(first.total, 21); assert.equal(first.hasMore, true);
  assert.equal(last.playlists.length, 1); assert.equal(last.hasMore, false);
  assert.deepEqual(playlistLink(last.playlists[0].url), { platform: 'wy', id: '21' });
  await assert.rejects(fetchOnlinePlaylists({ category: '粤语经典', fetchImpl: fetcher({ code: 200, playlists: [row()] }) }), isError('response'));
});

test('public recommendations use their own endpoint and stop rather than repeating on page two', async () => {
  let calls = 0;
  const fetchImpl = (async input => {
    calls++; const url = new URL(String(input)); assert.equal(url.pathname, '/api/personalized/playlist');
    return response({ code: 200, result: [{ id: 456, name: '真实推荐', picUrl: 'https://p2.music.126.net/recommend.jpg', copywriter: '公开推荐说明', trackCount: 80, playCount: 1234 }] });
  }) as typeof fetch;
  const first = await fetchOnlinePlaylists({ order: 'recommend', fetchImpl });
  assert.equal(first.playlists[0].cover, 'https://p2.music.126.net/recommend.jpg');
  assert.equal(first.playlists[0].description, '公开推荐说明'); assert.equal(first.playlists[0].creator, '');
  assert.equal(first.hasMore, false); assert.equal(first.total, 1);
  const second = await fetchOnlinePlaylists({ order: 'recommend', page: 2, fetchImpl });
  assert.equal(calls, 1); assert.deepEqual(second.playlists, []); assert.equal(second.hasMore, false);
});

test('an empty latest feed stays empty and is never replaced with hot playlists', async () => {
  let calls = 0;
  const result = await fetchOnlinePlaylists({ order: 'new', fetchImpl: (async input => {
    calls++; assert.equal(new URL(String(input)).searchParams.get('order'), 'new');
    return response({ code: 200, cat: '全部', playlists: [], total: 0, more: false });
  }) as typeof fetch });
  assert.equal(calls, 1); assert.deepEqual(result.playlists, []); assert.equal(result.hasMore, false); assert.equal(result.total, 0);
});

test('last-page decisions use upstream totals/more while bad rows and duplicate IDs cannot corrupt metadata', async () => {
  const result = await fetchOnlinePlaylists({ page: 2, fetchImpl: fetcher({ code: 200, total: 23, more: true, playlists: [row(), row(), { ...row(124), coverImgUrl: 'javascript:alert(1)', trackCount: -1 }, row('bad/id'), row(125, ''), row(9007199254740992)] }) });
  assert.equal(result.hasMore, false); assert.deepEqual(result.playlists.map(item => item.id), ['123', '124']);
  assert.equal(result.playlists[1].cover, ''); assert.equal(result.playlists[1].trackCount, 0);
  const stopped = await fetchOnlinePlaylists({ fetchImpl: fetcher({ code: 200, total: 1000, more: false, playlists: [row()] }) });
  assert.equal(stopped.hasMore, false);
  await assert.rejects(fetchOnlinePlaylists({ fetchImpl: fetcher({ code: 200, playlists: [{ id: 'not-an-id', name: '坏条目' }] }) }), isError('response'));
});

test('an upstream oversized page cannot cause remaining rows to be skipped by the page limit', async () => {
  const result = await fetchOnlinePlaylists({ fetchImpl: fetcher({ code: 200, total: 25, more: true, playlists: Array.from({ length: 25 }, (_, i) => row(i + 1)) }) });
  assert.equal(result.playlists.length, 20); assert.equal(result.hasMore, true);
  const terminal = await fetchOnlinePlaylists({ page: 2, fetchImpl: fetcher({ code: 200, total: 25, more: false, playlists: Array.from({ length: 5 }, (_, i) => row(i + 21)) }) });
  assert.equal(terminal.playlists.length, 5); assert.equal(terminal.hasMore, false);
});

test('invalid query parameters and already canceled requests never start a network request', async () => {
  let calls = 0; const fetchImpl = (async () => { calls++; return response({}); }) as typeof fetch;
  for (const page of [0, -1, 1.5, 501, NaN]) await assert.rejects(fetchOnlinePlaylists({ page, fetchImpl }), isError('invalid_request'));
  await assert.rejects(fetchOnlinePlaylists({ order: 'recommend', category: '华语', fetchImpl }), isError('invalid_request'));
  await assert.rejects(fetchOnlinePlaylists({ order: 'new', category: '粤语经典', fetchImpl }), isError('invalid_request'));
  const controller = new AbortController(); controller.abort();
  await assert.rejects(fetchOnlinePlaylists({ signal: controller.signal, fetchImpl }), error => isError('cancelled')(error) && (error as Error).name === 'AbortError');
  assert.equal(calls, 0);
});

test('HTTP, upstream, malformed and oversized failures stay distinct without fabricated fallback content', async () => {
  await assert.rejects(fetchOnlinePlaylists({ fetchImpl: (async () => response({}, 403)) as typeof fetch }), isError('unavailable'));
  await assert.rejects(fetchOnlinePlaylists({ fetchImpl: fetcher({ code: 301, message: 'login required' }) }), isError('unavailable'));
  await assert.rejects(fetchOnlinePlaylists({ fetchImpl: (async () => new Response('<html>upstream</html>')) as typeof fetch }), isError('response'));
  await assert.rejects(fetchOnlinePlaylists({ fetchImpl: fetcher({ code: 200, playlists: null }) }), isError('response'));
  await assert.rejects(fetchOnlinePlaylists({ fetchImpl: (async () => new Response('{}', { headers: { 'Content-Length': String(2 * 1024 * 1024 + 1) } })) as typeof fetch }), isError('response'));
  await assert.rejects(fetchOnlinePlaylists({ fetchImpl: fetcher({ code: 200, playlists: [], text: '字'.repeat(750_000) }) }), isError('response'));
  await assert.rejects(fetchOnlinePlaylists({ fetchImpl: (async () => { throw new Error('offline'); }) as typeof fetch }), isError('network'));
});

test('cancellation reaches fetch and ignores a late successful response', async () => {
  const controller = new AbortController(); let finish!: (value: Response) => void; let signal: AbortSignal | undefined;
  const pending = fetchOnlinePlaylists({ signal: controller.signal, fetchImpl: (async (_input, init) => { signal = init?.signal ?? undefined; return new Promise<Response>(resolve => { finish = resolve; }); }) as typeof fetch });
  controller.abort(); assert.equal(signal?.aborted, true);
  finish(response({ code: 200, playlists: [row()] }));
  await assert.rejects(pending, isError('cancelled'));
});

test('the request timeout aborts the transport and is not reported as a user cancellation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = fetchOnlinePlaylists({ fetchImpl: (async (_input, init) => new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }); })) as typeof fetch });
  const checked = assert.rejects(pending, error => isError('timeout')(error) && (error as Error).name !== 'AbortError');
  t.mock.timers.tick(15_000); await checked;
});
