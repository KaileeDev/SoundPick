import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync, strToU8 } from 'fflate';
import { applyPlaylistImport, decodePlaylistFile, fetchPlaylistImport, importSummary, lxImportTrack, parsePlaylistImport, playlistLink } from './playlist-import';
import { Library, selectLibrary, writeRecord } from './model';
const empty: Library = { version: 2, records: [], history: [] };
const song = (id = '123') => ({ id: `kw_${id}`, source: 'kw', name: `音乐${id}`, singer: '艺术家', interval: '03:20', meta: { songId: id, albumName: '专辑', qualitys: [{ type: '128k', size: null }] } });
const backup = (list: unknown[] = [song(), song(), { source: 'local', name: '文件', meta: { songId: '/private/music.mp3' } }]) => JSON.stringify({ type: 'playListPart_v2', data: { id: 'lx-list', name: '迁移歌单', list } });
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
test('a native verification response falls back to public NetEase tracks in playlist order', async () => {
  const calls: string[] = [];
  const track = (id: number) => ({ id, name: `曲目${id}`, artists: [{ name: '歌手' }], album: { name: '专辑' }, duration: 180_000 });
  const fetchImpl: typeof fetch = async (input, init) => {
    assert.equal(init?.credentials, 'omit');
    const url = new URL(String(input));
    calls.push(url.pathname);
    if (calls.length === 1) return response({ code: -462 });
    if (calls.length === 2) return response({ code: 200, playlist: { name: '公开精选', trackCount: 3, tracks: [track(31)], trackIds: [29, 31, 41].map(id => ({ id })) } });
    assert.deepEqual(JSON.parse(url.searchParams.get('ids') || '[]'), ['29', '41']);
    return response({ code: 200, songs: [track(41), track(29)] });
  };
  const plan = await fetchPlaylistImport('https://music.163.com/playlist?id=123', { fetchImpl });
  assert.deepEqual(calls, ['/api/v6/playlist/detail', '/api/v3/playlist/detail', '/api/song/detail']);
  assert.deepEqual(plan.playlists[0].trackIds, ['catalog:wy:29', 'catalog:wy:31', 'catalog:wy:41']);
  assert.equal(plan.total, 3);
  assert.equal(plan.failed, 0);
});
test('when rich NetEase details are unavailable the public track subset still imports', async () => {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async input => {
    const pathname = new URL(String(input)).pathname;
    calls.push(pathname);
    if (pathname !== '/api/playlist/detail') return response({ code: -462 });
    return response({ code: 200, result: { name: '公开精选', tracks: [{ id: 31, name: '公开曲目', artists: [{ name: '歌手' }], duration: 180_000 }] } });
  };
  const plan = await fetchPlaylistImport('https://music.163.com/playlist?id=123', { fetchImpl });
  assert.deepEqual(calls, ['/api/v6/playlist/detail', '/api/v3/playlist/detail', '/api/playlist/detail']);
  assert.deepEqual(plan.playlists[0].trackIds, ['catalog:wy:31']);
});
test('gzip lxmc and double-encoded LX JSON import with exact duplicate/failure counts', () => {
  const plan = parsePlaylistImport(decodePlaylistFile(gzipSync(strToU8(backup()))));
  assert.deepEqual({ total: plan.total, unique: plan.tracks.length, duplicates: plan.duplicates, failed: plan.failed }, { total: 3, unique: 1, duplicates: 1, failed: 1 });
  assert.equal(plan.tracks[0].duration, 200); assert.equal(plan.tracks[0].musicInfo?.songmid, 123);
  const first = applyPlaylistImport(empty, plan, 10);
  assert.deepEqual(importSummary(plan, first), { added: 0, duplicates: 2, failed: 1, playlists: 1 });
  const again = applyPlaylistImport(first, plan, 20);
  assert.equal(selectLibrary(again.records).playlists.length, 1); assert.equal(selectLibrary(again.records).tracks.length, 1);
  assert.equal(parsePlaylistImport(JSON.stringify(backup())).tracks.length, 1);
});
test('old LX music info and all five platforms retain identifiers required by scripts', () => {
  const old = lxImportTrack({ source: 'kw', songmid: '123', name: '旧曲目', singer: '歌手', albumName: '专辑', interval: '01:30', types: [] });
  assert.equal(old?.id, 'catalog:kw:123');
  for (const source of ['kw', 'kg', 'wy', 'tx', 'mg']) {
    const item = lxImportTrack({ ...song(), source, meta: { songId: '123', copyrightId: '456', albumName: '专辑', hash: 'a'.repeat(32), strMediaMid: 'media123', id: 999, qualitys: [] } });
    assert.ok(item); assert.equal(item.musicInfo?.source, source);
    if (source === 'kg') assert.equal(item.musicInfo?.hash, 'a'.repeat(32));
    if (source === 'tx') assert.equal(item.musicInfo?.strMediaMid, 'media123');
    if (source === 'mg') assert.equal(item.id, 'catalog:mg:456');
  }
});
test('invalid imports and oversized compressed output fail without mutating a library', () => {
  const original = JSON.stringify(empty);
  assert.throws(() => parsePlaylistImport('{bad'));
  assert.throws(() => parsePlaylistImport(JSON.stringify({ type: 'playList_v2', data: [{ name: '缺少list' }] })));
  assert.throws(() => decodePlaylistFile(new Uint8Array([31, 139, 0, 1])));
  const packed = gzipSync(strToU8(backup()));
  for (const cut of [1, 4, 8]) assert.throws(() => decodePlaylistFile(packed.subarray(0, packed.length - cut)), /校验|完整|损坏/);
  const corrupt = packed.slice(); corrupt[corrupt.length - 8] ^= 1;
  assert.throws(() => decodePlaylistFile(corrupt), /校验/);
  assert.throws(() => decodePlaylistFile(gzipSync(new Uint8Array(18 * 1024 * 1024 + 1))), /18 MiB/);
  const bad = parsePlaylistImport(backup([song()])); bad.tracks[0].title = '';
  assert.throws(() => applyPlaylistImport(empty, bad, 10)); assert.equal(JSON.stringify(empty), original);
});
test('explicit own-backup import restores deleted tracks and creates a new playlist identity with an accurate report', () => {
  const original = applyPlaylistImport(empty, parsePlaylistImport(backup([song()])), 10);
  const exported = JSON.stringify({ version: 2, records: original.records });
  const playlist = selectLibrary(original.records).playlists[0];
  let deleted = writeRecord(original, 'track', 'catalog:kw:123', {}, true, 20);
  deleted = writeRecord(deleted, 'playlist', playlist.id, {}, true, 20);
  const plan = parsePlaylistImport(exported);
  assert.equal(importSummary(plan, deleted).added, 1);
  const restored = selectLibrary(applyPlaylistImport(deleted, plan, 30).records);
  assert.equal(restored.tracks.length, 1); assert.equal(restored.playlists.length, 1);
  assert.notEqual(restored.playlists[0].id, playlist.id);
});
test('large import creates 2000 tracks atomically and preserves local custom metadata on reimport', () => {
  const plan = parsePlaylistImport(backup(Array.from({ length: 2000 }, (_, i) => song(String(i + 1)))));
  const first = applyPlaylistImport(empty, plan, 10); assert.equal(selectLibrary(first.records).tracks.length, 2000);
  const edited = writeRecord(first, 'track', plan.tracks[0].id, { ...plan.tracks[0], title: '自己整理的名称' }, false, 20);
  const again = applyPlaylistImport(edited, plan, 30); assert.equal(selectLibrary(again.records).tracks[0].title, '自己整理的名称');
});
test('only explicit supported public playlist links are accepted', () => {
  assert.deepEqual(playlistLink('https://music.163.com/#/playlist?id=123'), { platform: 'wy', id: '123' });
  assert.deepEqual(playlistLink('https://y.qq.com/n/ryqq/playlist/456'), { platform: 'tx', id: '456' });
  assert.deepEqual(playlistLink('https://www.kuwo.cn/playlist_detail/789'), { platform: 'kw', id: '789' });
  for (const url of ['https://music.163.com.evil.test/playlist?id=123', 'http://127.0.0.1/playlist?id=123', 'https://u:p@music.163.com/playlist?id=123', 'https://music.163.com/playlist?id=bad']) assert.throws(() => playlistLink(url));
});
test('Kuwo import reads every page and reports malformed and repeated entries', async () => {
  const urls: string[] = [];
  const result = await fetchPlaylistImport('https://www.kuwo.cn/playlist_detail/123', { fetchImpl: (async input => {
    const url = String(input); urls.push(url); const page = new URL(url).searchParams.get('pn');
    return response({ result: 'ok', title: '公开歌单', total: 3, musiclist: page === '0' ? [{ id: 1, name: '第一首' }, { id: 2, name: '第二首' }] : [{ id: 2, name: '第二首' }] });
  }) as typeof fetch });
  assert.equal(urls.length, 2); assert.ok(urls[1].includes('pn=1')); assert.equal(result.tracks.length, 2); assert.equal(result.duplicates, 1);
});
test('Netease resolves remaining track ids; QQ reports unavailable remainder; cancellation never returns partial import', async () => {
  const wy = await fetchPlaylistImport('https://music.163.com/playlist?id=123', { fetchImpl: (async input => String(input).includes('song/detail') ? response({ code: 200, songs: [{ id: 2, name: '第二首', artists: [{ name: '歌手' }] }] }) : response({ code: 200, result: { name: '网易歌单', trackCount: 2, tracks: [{ id: 1, name: '第一首' }], trackIds: [{ id: 1 }, { id: 2 }] } })) as typeof fetch });
  assert.equal(wy.tracks.length, 2); assert.equal(wy.failed, 0);
  const qq = await fetchPlaylistImport('https://y.qq.com/n/ryqq/playlist/123', { fetchImpl: (async () => response({ code: 0, cdlist: [{ dissname: 'QQ歌单', total_song_num: 2, songlist: [{ mid: 'abc123', title: '音乐', singer: [{ name: '歌手' }] }] }] })) as typeof fetch });
  assert.equal(qq.tracks.length, 1); assert.equal(qq.failed, 1);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(fetchPlaylistImport('https://music.163.com/playlist?id=123', { signal: controller.signal, fetchImpl: (async () => response({ code: 200, result: { tracks: [] } })) as typeof fetch }), /取消/);
});
test('Netease import follows authoritative track-id order despite reordered or extra detail rows', async () => {
  const result = await fetchPlaylistImport('https://music.163.com/playlist?id=123', { fetchImpl: (async input => String(input).includes('song/detail') ? response({ code: 200, songs: [3, 2, 4, 999].map(id => ({ id, name: `曲目${id}` })) }) : response({ code: 200, result: { trackCount: 4, tracks: [{ id: 1, name: '第一首' }], trackIds: [1, 2, 3, 4].map(id => ({ id })) } })) as typeof fetch });
  assert.deepEqual(result.playlists[0].trackIds, [1, 2, 3, 4].map(id => `catalog:wy:${id}`));
  assert.equal(result.tracks.length, 4); assert.equal(result.failed, 0);
});
test('Netease playlists with a ten-song preview import and save all batches in playlist order', async () => {
  const ids = Array.from({ length: 115 }, (_, i) => i + 1);
  const songRow = (id: number) => ({ id, name: `曲目${id}`, ar: [{ name: '歌手' }] });
  const batches: number[] = [];
  const plan = await fetchPlaylistImport('https://music.163.com/playlist?id=123', { fetchImpl: async input => {
    const url = new URL(String(input));
    if (url.pathname === '/api/v6/playlist/detail') {
      return response({ code: 200, playlist: { name: '完整歌单', trackCount: ids.length,
        tracks: ids.slice(0, 10).map(songRow), trackIds: ids.map(id => ({ id })) } });
    }
    assert.equal(url.pathname, '/api/song/detail');
    const requested = JSON.parse(url.searchParams.get('ids')!) as string[];
    batches.push(requested.length);
    return response({ code: 200, songs: requested.reverse().map(id => songRow(Number(id))) });
  } });
  assert.deepEqual(batches, [100, 5]);
  assert.equal(plan.failed, 0);
  const saved = selectLibrary(applyPlaylistImport(empty, plan).records);
  assert.deepEqual(saved.playlists[0].trackIds, ids.map(id => `catalog:wy:${id}`));
  assert.equal(saved.tracks.length, ids.length);
});
