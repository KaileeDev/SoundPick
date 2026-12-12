/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { strToU8 } from 'fflate';
import { decodeLyricsBytes, demoLyrics, fetchLyrics, lyricLineAt, LyricsError, LyricsRequestSession, lyricSeekTime, MAX_LYRIC_BYTES, normalizeLyricOffset, parseLrc } from './lyrics';
import { LyricsRepository, LYRICS_STORAGE_KEY } from './lyrics-store';
import { colorOsLyricInfo } from './media-lyrics';
import { Track } from './model';
const song = (platform: Track['platform'] = 'kw', info: Record<string, unknown> = {}): Track => ({ id: `catalog:${platform}:123`, title: '测试歌曲', artist: '测试歌手', album: '测试专辑', duration: 120, cover: 'coast', source: 'custom', platform, musicInfo: { songmid: 123, ...info } });
const lrc = '[ti:测试歌曲]\n[00:01.00]第一行\n[00:02.500]第二行';
const response = (body: unknown): Response => new Response(JSON.stringify(body));
const b64 = (value: string) => Buffer.from(value).toString('base64');

test('LRC parsing expands repeated timestamps, combines simultaneous lines and applies metadata offset once', () => {
  const parsed = parseLrc('\uFEFF[ti:测试歌曲]\r\n[ar:测试歌手]\n[al:专辑]\n[offset:+250]\n[00:02][00:01.500]同一句\n[00:02.00]译文\n[00:02.000]译文\n[00:03.05]\n[by:测试]');
  assert.equal(parsed.synced, true); assert.equal(parsed.metadata.offsetMs, 250);
  assert.equal(parsed.metadata.title, '测试歌曲'); assert.equal(parsed.metadata.artist, '测试歌手');
  assert.deepEqual(parsed.lines, [{ time: 1.25, text: '同一句' }, { time: 1.75, text: '同一句\n译文' }, { time: 2.8, text: '' }]);
  assert.equal(lyricLineAt(parsed.lines, 1.249), -1); assert.equal(lyricLineAt(parsed.lines, 1.25), 0);
  assert.equal(lyricLineAt(parsed.lines, 1.75), 1); assert.equal(lyricLineAt(parsed.lines, 100), 2);
  assert.equal(lyricLineAt(parsed.lines, 1.75, .5), 0);
  assert.equal(lyricSeekTime(parsed.lines[1], .5, 10), 2.25);
  assert.equal(lyricSeekTime(parsed.lines[1], -30, 10), 0);
  assert.equal(lyricSeekTime(parsed.lines[1], 30, 10), 10);
});

test('plain text fallback stays readable and malformed metadata or timestamps never masquerade as valid timing', () => {
  const plain = parseLrc('[ti:无时间轴]\n这是第一行\n这是第二行');
  assert.equal(plain.synced, false); assert.equal(plain.plainText, '这是第一行\n这是第二行'); assert.deepEqual(plain.lines, []);
  const parsed = parseLrc('[offset:infinity]\n[00:61.00]无效\n[9999:00]过长\n[01:02:30]旧式百分秒\n[00:05]正常');
  assert.equal(parsed.metadata.offsetMs, 0); assert.equal(parsed.warnings.length, 3);
  assert.deepEqual(parsed.lines.map(line => line.time), [5, 62.3]);
  assert.throws(() => parseLrc('[ti:只有标签]'), /可显示/);
  assert.throws(() => parseLrc(''), /为空/);
  assert.throws(() => parseLrc('<html>verification</html>'), /文本歌词/);
  assert.throws(() => parseLrc('x\u0000y'), /文本歌词/);
  assert.equal(normalizeLyricOffset(NaN), 0); assert.equal(normalizeLyricOffset(1000), 30); assert.equal(normalizeLyricOffset(-.6), -.5);
});

test('ColorOS media lyrics apply the card’s display lead and preserve the player’s offsets', () => {
  const track = song('kg');
  const parsed = parseLrc('[offset:250]\n[00:01]第一句\n[00:02]第二句\n[00:03]');
  const payload = colorOsLyricInfo(track, parsed, .5);
  assert.ok(payload);
  const metadata = JSON.parse(payload);
  assert.deepEqual(metadata, {
    songId: track.id, songName: track.title, artist: track.artist, lyricType: 0, noLyric: false,
    lyric: '[00:01.050]第一句\n[00:02.050]第二句\n[00:03.050]',
  });
  const defaultOffset = colorOsLyricInfo(track, parsed, 0);
  assert.ok(defaultOffset);
  assert.equal(JSON.parse(defaultOffset).lyric, '[00:00.550]第一句\n[00:01.550]第二句\n[00:02.550]');
  assert.equal(parsed.lines[0].time, .75);
  const advanced = colorOsLyricInfo(track, parsed, -2);
  assert.ok(advanced);
  assert.equal(JSON.parse(advanced).lyric, '[00:00.000]第二句\n[00:00.550]');
  assert.equal(colorOsLyricInfo(track, parseLrc('无时间轴歌词'), 0), undefined);
  assert.equal(colorOsLyricInfo(track, parseLrc('[00:01]'), 0), undefined);
  const large = parseLrc(Array.from({ length: 23 }, (_, i) => `[00:${String(i).padStart(2, '0')}]${'长'.repeat(1000)}`).join('\n'));
  assert.equal(colorOsLyricInfo(track, large, 0), undefined);
});

test('ColorOS media lyrics publish a short speaker cue with its sung line', () => {
  const parsed = parseLrc('[00:05.05]男：\n[00:05.10]第一句\n[00:08.690]女：\n[00:09]第二句\n[00:13]合：\n[00:14]最后一句');
  const payload = colorOsLyricInfo(song('kg'), parsed, 0);
  assert.ok(payload);
  assert.equal(JSON.parse(payload).lyric, '[00:04.900]男：第一句\n[00:08.800]女：第二句\n[00:12.800]合：\n[00:13.800]最后一句');
  assert.equal(parsed.lines.length, 6);
});

test('parser bounds bytes, source lines, individual lines and timestamp expansion', () => {
  assert.throws(() => parseLrc('歌'.repeat(MAX_LYRIC_BYTES / 2)), /256 KiB/);
  assert.throws(() => parseLrc('x'.repeat(4097)), /单行长度/);
  assert.throws(() => parseLrc('x\n'.repeat(4001)), /行数/);
  assert.throws(() => parseLrc('[00:01]'.repeat(33) + 'x'), /时间标记过多/);
  assert.throws(() => parseLrc(Array.from({ length: 2001 }, (_, i) => `[${Math.floor(i / 60)}:${String(i % 60).padStart(2, '0')}]x`).join('\n')), /时间标记过多/);
});

test('UTF-8 and UTF-16 local LRC decoding preserves Chinese and rejects binary, partial or oversized files', () => {
  assert.equal(decodeLyricsBytes(strToU8(lrc)), lrc);
  assert.equal(decodeLyricsBytes(new Uint8Array(Buffer.from('\uFEFF' + lrc, 'utf16le'))), lrc);
  const be = new Uint8Array(Buffer.from('\uFEFF' + lrc, 'utf16le')); for (let i = 0; i < be.length; i += 2) [be[i], be[i + 1]] = [be[i + 1], be[i]];
  assert.equal(decodeLyricsBytes(be), lrc);
  assert.throws(() => decodeLyricsBytes(new Uint8Array([255, 254, 1])), /不完整/);
  assert.throws(() => decodeLyricsBytes(new Uint8Array(MAX_LYRIC_BYTES + 1)), /256 KiB/);
  assert.throws(() => decodeLyricsBytes(new Uint8Array([255, 128, 0])), /编码|文本歌词/);
});

test('provider adapters use exact metadata, fixed hosts and omit credentials', async () => {
  const requests: URL[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input)); requests.push(url);
    assert.equal(url.protocol, 'https:'); assert.equal(init?.credentials, 'omit'); assert.equal(init?.redirect, 'error'); assert.ok(init?.signal);
    if (url.hostname === 'www.kuwo.cn') return response({ code: 200, data: { lrclist: [{ time: '1.00', lineLyric: '第一行' }, { time: '2.5', lineLyric: '第二行' }] } });
    if (url.hostname === 'music.163.com') return response({ code: 200, lrc: { lyric: lrc } });
    if (url.hostname === 'c.y.qq.com') return response({ code: 0, lyric: b64(lrc) });
    if (url.hostname === 'krcs.kugou.com') return url.pathname === '/search' ? response({ candidates: [{ id: '1', accesskey: 'valid', song: '错误歌曲', singer: '测试歌手', duration: 120000 }, { id: '2', accesskey: 'valid', song: '测试歌曲', singer: '测试歌手', duration: 120000 }] }) : response({ fmt: 'lrc', content: b64(lrc) });
    if (url.hostname === 'd.musicapp.migu.cn') return new Response(lrc);
    throw new Error('unexpected host');
  };
  for (const platform of ['kw', 'wy', 'tx', 'kg', 'mg'] as const) {
    const document = await fetchLyrics(song(platform, { hash: 'a'.repeat(32), copyrightId: 'CopyrightId', lrcUrl: 'https://d.musicapp.migu.cn/data/resource.lrc' }), { fetchImpl });
    assert.equal(document.parsed.lines.length, 2); assert.equal(document.origin, 'platform');
  }
  assert.equal(requests.find(url => url.hostname === 'music.163.com')!.searchParams.get('id'), '123');
  assert.equal(requests.find(url => url.pathname === '/download')!.searchParams.get('id'), '2', 'mismatched Kugou candidates must not be selected');
  assert.equal(requests.find(url => url.hostname === 'www.kuwo.cn')!.searchParams.get('musicId'), '123');
});

test('unavailable, empty, oversized and failed requests remain distinct and never execute arbitrary metadata URLs', async () => {
  await assert.rejects(fetchLyrics({ ...song(), source: 'local' }), /本地 LRC/);
  await assert.rejects(fetchLyrics(song('wy'), { fetchImpl: async () => response({ code: 200, lrc: { lyric: '' } }) }), /暂无/);
  await assert.rejects(fetchLyrics(song('kw'), { fetchImpl: async () => new Response('blocked', { status: 503 }) }), /HTTP 503/);
  await assert.rejects(fetchLyrics(song('kw'), { fetchImpl: async () => new Response('<html>blocked</html>') }), /有效歌词数据/);
  await assert.rejects(fetchLyrics(song('kw'), { fetchImpl: async () => { throw new Error('network'); } }), error => error instanceof LyricsError && error.code === 'network');
  await assert.rejects(fetchLyrics(song('kw'), { fetchImpl: async () => new Response('{}', { headers: { 'content-length': '2000000' } }) }), /过大/);
  await assert.rejects(fetchLyrics(song('kg', { hash: 'a'.repeat(32) }), { fetchImpl: async () => response({ candidates: [{ song: '测试歌曲', singer: '其他歌手', id: '1', accesskey: 'valid', duration: 120000 }] }) }), /匹配/);
  let requested = '';
  await assert.rejects(fetchLyrics(song('mg', { lrcUrl: 'https://evil.example/lyrics.lrc', copyrightId: 'safe' }), { fetchImpl: async url => { requested = String(url); return response({ code: '000000', resource: [] }); } }), /官方 LRC/);
  assert.equal(new URL(requested).hostname, 'c.musicapp.migu.cn');
});

test('abort, timeout and stale successful responses cannot become a new song\'s lyrics', async () => {
  const aborted = new AbortController(); aborted.abort();
  let called = false;
  await assert.rejects(fetchLyrics(song('wy'), { signal: aborted.signal, fetchImpl: async () => { called = true; return response({}); } }), { name: 'AbortError' });
  assert.equal(called, false);
  const controller = new AbortController();
  let finish: ((response: Response) => void) | undefined;
  const pending = fetchLyrics(song('wy'), { signal: controller.signal, fetchImpl: async () => new Promise(resolve => { finish = resolve; }) });
  controller.abort(); finish!(response({ code: 200, lrc: { lyric: lrc } }));
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(fetchLyrics(song('wy'), { timeoutMs: 100, fetchImpl: async (_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('abort')), { once: true })) }), error => error instanceof LyricsError && error.code === 'timeout');
  const session = new LyricsRequestSession(), old = session.begin(), next = session.begin();
  assert.equal(old.controller.signal.aborted, true); assert.equal(session.isCurrent(old), false); assert.equal(session.isCurrent(next), true);
  session.cancel(); assert.equal(session.isCurrent(next), false);
});

test('demo time axes are clearly original instrumental captions and never need a lyrics service', async () => {
  const demo: Track = { ...song(), id: 'demo-coast', source: 'demo', title: '海风来信' };
  const result = await fetchLyrics(demo, { fetchImpl: async () => { throw new Error('unexpected request'); } });
  assert.equal(result.origin, 'demo'); assert.match(result.source, /器乐提示，非演唱歌词/); assert.equal(result.parsed.lines.length, 5);
  assert.equal(demoLyrics({ ...demo, source: 'custom' }), null);
});

function storage(seed: string | null = null) {
  let raw = seed, fail = false;
  return { value: () => raw, fail: (value: boolean) => { fail = value; }, getItem: async (_key: string) => raw, setItem: async (key: string, value: string) => { assert.equal(key, LYRICS_STORAGE_KEY); if (fail) throw new Error('storage full'); raw = value; } };
}
test('local overrides, platform cache and per-track offsets persist independently and clear back to automatic lookup', async () => {
  const disk = storage(), repository = new LyricsRepository(disk);
  await Promise.all([repository.saveRemote('song-a', lrc, '网易云歌词', 1), repository.setOffset('song-a', 1.5), repository.saveLocal('song-a', '[00:01]本地文件', 'mine.lrc'), repository.setOffset('song-b', -.5)]);
  const saved = await repository.get('song-a'); assert.equal(saved.offset, 1.5); assert.equal(saved.local!.name, 'mine.lrc'); assert.equal(saved.remote!.text, lrc);
  const reopened = new LyricsRepository(disk); assert.equal((await reopened.get('song-b')).offset, -.5); assert.equal((await reopened.get('song-a')).local!.text, '[00:01]本地文件');
  await reopened.clearLocal('song-a'); assert.equal((await reopened.get('song-a')).local, undefined); assert.equal((await reopened.get('song-a')).remote!.text, lrc);
  await reopened.clearRemote('song-a'); assert.deepEqual(await reopened.get('song-a'), { offset: 1.5 });
});

test('failed lyric writes and invalid imports retain the previous saved document and offsets', async () => {
  const disk = storage(), repository = new LyricsRepository(disk);
  await repository.saveLocal('song-a', lrc, 'original.lrc'); await repository.setOffset('song-a', .5);
  const before = disk.value();
  assert.throws(() => repository.saveLocal('song-a', '', 'bad.lrc'), /为空/); assert.equal(disk.value(), before);
  disk.fail(true); await assert.rejects(repository.setOffset('song-a', 2), /storage full/);
  assert.equal((await repository.get('song-a')).offset, .5); assert.equal((await repository.get('song-a')).local!.name, 'original.lrc');
  disk.fail(false); await repository.setOffset('song-a', 2); assert.equal((await repository.get('song-a')).offset, 2);
  const damaged = storage('{broken'); await assert.rejects(new LyricsRepository(damaged).get('song-a'), /原数据/); assert.equal(damaged.value(), '{broken');
});

test('cache eviction preserves user LRC and saved offsets while removing old platform text', async () => {
  const disk = storage(), repository = new LyricsRepository(disk);
  await repository.saveLocal('local-song', lrc, 'keep.lrc'); await repository.setOffset('song-0', 2);
  for (let i = 0; i < 81; i++) await repository.saveRemote(`song-${i}`, lrc, '平台歌词', i + 1);
  assert.equal((await repository.get('local-song')).local!.name, 'keep.lrc');
  assert.equal((await repository.get('song-0')).offset, 2); assert.equal((await repository.get('song-0')).remote, undefined);
  assert.ok((await repository.get('song-80')).remote);
});

test('enhanced LRC preserves spacing, offsets, translations and repeated word timings', () => {
  const { lines } = parseLrc('[offset:250]\n[00:01][00:11]<00:01>A <00:01.50>B<00:02>\n[00:01]译句');
  assert.equal(lines[0].text, 'A B\n译句');
  assert.deepEqual(lines[0].words, [{ time: .75, text: 'A ' }, { time: 1.25, text: 'B' }]);
  assert.equal(lines[1].words?.[1].time, 11.25);
  assert.deepEqual(parseLrc('[00:01]<00:03>A<00:02>B').lines, [{ time: 1, text: 'AB' }]);
});
test('matching platform translations survive caching without adding unrelated timestamps or invalidating lyrics', async () => {
  const original = '[offset:250]\n[00:01]hello';
  for (const translation of ['[00:00.75]你好\n[00:07]错位', '<html>', '']) {
    const result = await fetchLyrics(song('wy'), { fetchImpl: async () => response({ code: 200, lrc: { lyric: original }, tlyric: { lyric: translation } }) });
    assert.deepEqual(result.parsed.lines, [{ time: .75, text: translation.startsWith('[') ? 'hello\n你好' : 'hello' }]);
    assert.deepEqual(parseLrc(result.text).lines, result.parsed.lines);
  }
});

test('a transient read failure can be retried without replacing user-imported lyrics', async () => {
  const disk = storage();
  await new LyricsRepository(disk).saveLocal('saved', lrc, 'keep.lrc');
  const before = disk.value();
  let calls = 0;
  const repo = new LyricsRepository({ ...disk, getItem: async key => {
    if (++calls === 1) throw new Error('device locked');
    return disk.getItem(key);
  } });
  await assert.rejects(repo.setOffset('other', 1), /device locked/);
  assert.equal(disk.value(), before);
  const [saved] = await Promise.all([repo.get('saved'), repo.get('other')]);
  assert.equal(calls, 2);
  assert.equal(saved.local?.name, 'keep.lrc');
  await repo.setOffset('other', .5);
  assert.equal((await new LyricsRepository(disk).get('saved')).local?.text, lrc);
});
