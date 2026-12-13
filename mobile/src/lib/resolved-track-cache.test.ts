import test from 'node:test';
import assert from 'node:assert/strict';
import { Track } from './model';
import { ResolvedTrackCache, resolvedTrackKey, chooseRefreshingURL } from './resolved-track-cache';

const track = (id = 'a'): Track => ({ id, title: '歌曲', artist: '歌手', album: '专辑', cover: 'coast', duration: 48, source: 'custom', platform: 'kw', musicInfo: { songmid: id, name: '歌曲', albumName: '专辑', types: [{ type: '320k' }] } });
const key = (id: string) => resolvedTrackKey('source-a', track(id), '320k');
const remember = (cache: ResolvedTrackCache, id: string) => cache.set(key(id), id, `https://example.test/${id}.mp3`, cache.begin());

test('playback URL keys separate sources, platforms, metadata, track identities and actual quality', () => {
  const base = track(), original = resolvedTrackKey('source-a', base, '320k');
  const variants = [
    resolvedTrackKey('source-b', base, '320k'),
    resolvedTrackKey('source-a', { ...base, platform: 'tx' }, '320k'),
    resolvedTrackKey('source-a', { ...base, id: 'other' }, '320k'),
    resolvedTrackKey('source-a', { ...base, title: '另一版本' }, '320k'),
    resolvedTrackKey('source-a', { ...base, artist: '其他歌手' }, '320k'),
    resolvedTrackKey('source-a', { ...base, album: '其他专辑' }, '320k'),
    resolvedTrackKey('source-a', { ...base, musicInfo: { ...base.musicInfo, songmid: 'other' } }, '320k'),
    resolvedTrackKey('source-a', base, '128k'),
  ];
  assert.ok(variants.every(value => value !== original));
  assert.equal(resolvedTrackKey('source-a', { ...base, musicInfo: { types: [{ type: '320k' }], albumName: '专辑', name: '歌曲', songmid: 'a' } }, '320k'), original);
});

test('playback URLs expire at sixty seconds and hits do not extend signed URL lifetime', () => {
  let now = 1000;
  const cache = new ResolvedTrackCache(() => now);
  remember(cache, 'a');
  now = 60_999; assert.equal(cache.get(key('a')), 'https://example.test/a.mp3');
  now = 61_000; assert.equal(cache.get(key('a')), undefined);
});

test('only twelve recently used playback URLs are retained', () => {
  const cache = new ResolvedTrackCache(() => 0);
  for (let i = 0; i < 12; i++) remember(cache, String(i));
  assert.ok(cache.get(key('0')));
  remember(cache, '12');
  assert.equal(cache.get(key('1')), undefined);
  assert.ok(cache.get(key('0'))); assert.ok(cache.get(key('12')));
});

test('canceled, superseded and cleared resolutions cannot populate the cache', () => {
  const cache = new ResolvedTrackCache();
  const canceled = cache.begin(); cache.cancel();
  cache.set(key('a'), 'a', 'https://example.test/canceled.mp3', canceled);
  const superseded = cache.begin(); cache.begin();
  cache.set(key('b'), 'b', 'https://example.test/old.mp3', superseded);
  const oldSource = cache.begin(); cache.clear();
  cache.set(key('c'), 'c', 'https://example.test/previous-source.mp3', oldSource);
  for (const id of ['a', 'b', 'c']) assert.equal(cache.get(key(id)), undefined);
  remember(cache, 'fresh'); assert.ok(cache.get(key('fresh')));
});

test('media failure invalidates every cached variant and pending result of that track', () => {
  const cache = new ResolvedTrackCache();
  remember(cache, 'a'); remember(cache, 'b');
  const alternate = resolvedTrackKey('source-b', track('a'), '128k');
  cache.set(alternate, 'a', 'https://example.test/alternate.mp3', cache.begin());
  const pending = cache.begin();
  cache.invalidate('a');
  cache.set(key('a'), 'a', 'https://example.test/late.mp3', pending);
  assert.equal(cache.get(key('a')), undefined); assert.equal(cache.get(alternate), undefined);
  assert.ok(cache.get(key('b')));
  cache.clear(); assert.equal(cache.get(key('b')), undefined);
});

test('near-end refresh detects a URL that will expire before the next song, without discarding a usable hit', () => {
  let now = 0;
  const cache = new ResolvedTrackCache(() => now);
  remember(cache, 'next');
  now = 49_000;
  assert.equal(cache.get(key('next'), 12_000), undefined);
  assert.equal(cache.get(key('next')), 'https://example.test/next.mp3');
  cache.set(key('next'), 'next', 'https://example.test/refreshed.mp3', cache.ticket());
  now += 12_000;
  assert.equal(cache.get(key('next')), 'https://example.test/refreshed.mp3');
});

test('refresh in flight wins a switch before the previous URL expires', async () => {
  const result = await chooseRefreshingURL(Promise.resolve('new'), () => 'almost-expired', 50);
  assert.deepEqual(result, { url: 'new', refreshed: true });
});

test('slow refresh cannot hold a usable next URL hostage or renew its expiry', async () => {
  let time = 0;
  const cache = new ResolvedTrackCache(() => time);
  remember(cache, 'next'); time = 55_000;
  const result = await chooseRefreshingURL(new Promise(() => {}), () => cache.get(key('next')), 1);
  assert.deepEqual(result, { url: 'https://example.test/next.mp3', refreshed: false });
  time = 60_000;
  assert.equal(cache.get(key('next')), undefined);
});

test('refresh failure uses a still valid fallback only, never a canceled result', async () => {
  const cache = new ResolvedTrackCache();
  remember(cache, 'next');
  const ticket = cache.ticket();
  const fallback = () => cache.isCurrent(ticket) ? cache.get(key('next')) : undefined;
  assert.equal((await chooseRefreshingURL(Promise.reject(Error('expired')), fallback)).refreshed, false);
  cache.cancel();
  await assert.rejects(chooseRefreshingURL(Promise.reject(Error('canceled')), fallback), /canceled/);
});

test('an entry expiring while waiting cannot be handed to the decoder', async () => {
  let now = 0;
  const cache = new ResolvedTrackCache(() => now);
  remember(cache, 'next');
  let finish!: (url: string) => void;
  const fresh = new Promise<string>(resolve => { finish = resolve; });
  const result = chooseRefreshingURL(fresh, () => cache.get(key('next')), 1);
  now = 65_000;
  await new Promise(resolve => setTimeout(resolve, 5));
  finish('new');
  assert.deepEqual(await result, { url: 'new', refreshed: true });
});
