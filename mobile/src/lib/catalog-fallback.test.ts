import assert from 'node:assert/strict';
import test from 'node:test';
import { searchAvailableCatalog } from './catalog-fallback';

const kw = { TOTAL: 1, abslist: [{ MUSICRID: 'MUSIC_7', SONGNAME: '目录样本', ARTIST: '歌手' }] };
const wy = { code: 200, result: { songCount: 1, songs: [{ id: 9, name: '备用目录', artists: [{ name: '歌手' }], duration: 240000 }] } };

test('automatic catalogue discovery prefers Kuwo even when the result has no artwork', async () => {
  const calls: URL[] = [];
  const result = await searchAvailableCatalog('歌手', ['wy', 'kg', 'kw'], { artist: '歌手', fetchImpl: (async input => {
    calls.push(new URL(String(input))); return new Response(JSON.stringify(kw));
  }) as typeof fetch });
  assert.equal(result.platform, 'kw'); assert.equal(result.tracks[0].platform, 'kw');
  assert.deepEqual(calls.map(url => url.hostname), ['search.kuwo.cn']);
});

test('catalogue errors and empty results advance from Kuwo to Kugou to Netease', async () => {
  const calls: URL[] = [];
  const result = await searchAvailableCatalog('歌手', ['tx', 'wy', 'kg', 'kw'], { artist: '歌手', fetchImpl: (async input => {
    const url = new URL(String(input)); calls.push(url);
    if (url.hostname === 'search.kuwo.cn') return new Response('{}', { status: 503 });
    if (url.hostname === 'songsearch.kugou.com') return new Response(JSON.stringify({ status: 1, data: { total: 0, lists: [] } }));
    if (url.searchParams.has('ids')) return new Response(JSON.stringify({ songs: [] }));
    return new Response(JSON.stringify(wy));
  }) as typeof fetch });
  assert.equal(result.platform, 'wy'); assert.equal(result.tracks[0].musicInfo.songmid, 9);
  assert.deepEqual(calls.slice(0, 3).map(url => url.hostname), ['search.kuwo.cn', 'songsearch.kugou.com', 'music.163.com']);
});

test('pagination remains with its original platform and never switches after an error', async () => {
  let calls = 0;
  await assert.rejects(searchAvailableCatalog('歌手', ['kg', 'tx'], { platform: 'tx', page: 2, fetchImpl: (async input => {
    calls++; const url = new URL(String(input)); assert.equal(url.hostname, 'c.y.qq.com'); assert.equal(url.searchParams.get('p'), '2');
    return new Response('{}', { status: 503 });
  }) as typeof fetch }), /503/);
  assert.equal(calls, 1);
});

test('unsupported automatic platforms and cancelled requests make no additional calls', async () => {
  let calls = 0; const fetchImpl = (async () => { calls++; return new Response('{}'); }) as typeof fetch;
  await assert.rejects(searchAvailableCatalog('歌手', ['tx'], { fetchImpl }), /可自动选用的平台/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(searchAvailableCatalog('歌手', ['kg', 'tx'], { signal: controller.signal, fetchImpl }), { name: 'AbortError' });
  assert.equal(calls, 0);
  const active = new AbortController();
  await assert.rejects(searchAvailableCatalog('歌手', ['kg', 'tx'], { signal: active.signal, fetchImpl: (async (_input, init) => {
    calls++;
    return new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }); queueMicrotask(() => active.abort()); });
  }) as typeof fetch }), { name: 'AbortError' });
  assert.equal(calls, 1);
});
