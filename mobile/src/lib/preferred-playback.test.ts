import assert from 'node:assert/strict';
import test from 'node:test';
import { automaticPlaybackPlatforms, PreferredPlaybackCatalog, samePlaybackRecording } from './preferred-playback';
import { Track } from './model';

const original: Track = { id: 'catalog:kw:old', title: '年轮', artist: '张碧晨', album: '', duration: 274, cover: 'mountain', source: 'custom', platform: 'kw', musicInfo: { songmid: 'old' } };
const row = (id: number, title = '年轮', artist = '张碧晨', duration = 274) => ({ Audioid: id, OriSongName: title, SingerName: artist, Duration: duration, AlbumName: '花千骨 电视剧原声带', FileHash: String(id).padStart(32, '0'), AlbumImage: 'https://imge.kugou.com/stdmusic/400/album.jpg' });
const response = (rows: unknown[]) => new Response(JSON.stringify({ status: 1, data: { total: rows.length, lists: rows } }));

test('alternate recordings use real provider IDs and reuse a provider-specific metadata cache', async () => {
  let calls = 0, now = 0;
  const catalog = new PreferredPlaybackCatalog(() => now);
  const fetchImpl = (async (input: RequestInfo | URL) => {
    assert.equal(new URL(String(input)).hostname, 'songsearch.kugou.com'); calls++;
    return response([row(1, '年轮 (Live)'), row(2, '年轮', '别的歌手'), row(3, '年轮', '张碧晨', 29), row(4)]);
  }) as typeof fetch;
  const preferred = await catalog.match(original, 'kg', { fetchImpl });
  assert.equal(preferred.id, 'catalog:kg:4'); assert.equal(preferred.platform, 'kg');
  assert.equal(preferred.musicInfo?.hash, '00000000000000000000000000000004');
  assert.equal(original.platform, 'kw'); assert.equal(preferred.duration, 274);
  assert.equal(await catalog.match(original, 'kg', { fetchImpl }), preferred); assert.equal(calls, 1);
  now += 10 * 60_000; await catalog.match(original, 'kg', { fetchImpl }); assert.equal(calls, 2);
});

test('matching never changes singer sets or recording versions', async () => {
  for (const candidate of [row(1, '年轮 (Live)'), row(2, '年轮', '张碧晨????'), row(3, '年轮', '张碧晨&别人'), row(4, '年轮 (DJ版)'), row(5, '年轮 (29秒片段)')]) {
    await assert.rejects(new PreferredPlaybackCatalog().match(original, 'kg', { fetchImpl: (async () => response([candidate])) as typeof fetch }), /同歌手、同版本/);
  }
  assert.equal(samePlaybackRecording({ ...original, artist: '甲&乙' }, { title: '年轮', artist: '乙、甲' }), true);
  assert.equal(await new PreferredPlaybackCatalog().match(original, 'kw'), original);
  assert.deepEqual(automaticPlaybackPlatforms(original, ['wy', 'tx', 'kg', 'kw']), ['kw', 'kg', 'wy']);
  assert.deepEqual(automaticPlaybackPlatforms(original, ['wy', 'kg']), ['kg', 'wy']);
  assert.deepEqual(automaticPlaybackPlatforms({ ...original, platformSelection: 'manual' }, ['kw', 'kg', 'wy']), []);
  assert.deepEqual(automaticPlaybackPlatforms({ ...original, platform: 'tx' }, ['kw', 'kg', 'wy']), []);
});

test('cancelled metadata requests cannot commit a match or defeat the next selection', async () => {
  const catalog = new PreferredPlaybackCatalog(), controller = new AbortController();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  const fetchImpl = (async () => { calls++; await held; return response([row(4)]); }) as typeof fetch;
  const pending = catalog.match(original, 'kg', { fetchImpl, signal: controller.signal });
  controller.abort(); release();
  await assert.rejects(pending, { name: 'AbortError' });
  await catalog.match(original, 'kg', { fetchImpl }); assert.equal(calls, 2);
});
