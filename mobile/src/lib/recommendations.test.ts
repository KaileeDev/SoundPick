import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Track } from './model';
import { FollowedArtist } from './music-profile';
import {
  decodeRecommendationFingerprint, personalMix, recommendationArtists, recommendationFingerprint,
  RecommendationInput, RECOMMENDATION_VERSION, recommendTracks, shouldRefreshRecommendations,
} from './recommendations';

const song = (id: string, artist = '甲', title = id, platform: Track['platform'] = 'kg'): Track => ({ id, artist, title, album: '', cover: '', duration: 240, source: 'custom', platform, musicInfo: { songmid: id } });
const follow = (name: string): FollowedArtist => ({ id: name, name, image: '', addedAt: 0 });
const input = (patch: Partial<RecommendationInput> = {}): RecommendationInput => ({ tracks: [], favorites: new Set(), history: [], followed: [], ...patch });
const options = { daySeed: '2026-11-09' };
const ids = (tracks: Track[]) => tracks.map(track => track.id);

test('query seeds include new likes/listening beyond the first four follows, with a hard four-query cap', () => {
  const tracks = [song('like', '新点赞'), song('listen', '新收听')];
  const taste = input({ tracks, favorites: new Set(['like']), history: ['listen'], followed: ['旧一', '旧二', '旧三', '旧四', '旧五'].map(follow) });
  const selected = recommendationArtists(taste, { ...options, limit: 100 });
  assert.equal(selected.length, 4);
  assert.ok(selected.includes('新点赞'));
  assert.ok(selected.includes('新收听'));
  assert.deepEqual(recommendationArtists(input({ tracks }), options), []);
  assert.deepEqual(recommendationArtists(taste, { ...options, limit: 0 }), []);
});

test('cross-platform duplicate likes do not multiply one recording into stronger artist taste', () => {
  const copies = ['kg', 'tx', 'wy', 'mg'].map((platform, i) => song(`copy-${i}`, '重复歌手', '同一首歌', platform as Track['platform']));
  const originals = [song('first', '两首歌手'), song('second', '两首歌手')];
  const taste = input({ tracks: [...copies, ...originals], favorites: new Set([...copies, ...originals].map(track => track.id)) });
  assert.equal(recommendationArtists(taste, options)[0], '两首歌手');
});

test('same-artist unheard songs rank ahead of recent plays, including a different-platform copy of a recent song', () => {
  const known = [song('played', '喜欢歌手', '最近听过'), song('old', '喜欢歌手', '旧歌')];
  const candidates = [song('played-wy', '喜欢歌手', '最近听过', 'wy'), known[1], song('new', '喜欢歌手', '未听过')];
  const taste = input({ tracks: known, followed: [follow('喜欢歌手')], history: ['played', 'old'] });
  assert.deepEqual(ids(recommendTracks(candidates, taste, options)), ['new', 'old', 'played-wy']);
});

test('artist diversity counterbalances repeated high-affinity candidates', () => {
  const a = Array.from({ length: 8 }, (_, i) => song(`a${i}`, '甲'));
  const b = Array.from({ length: 4 }, (_, i) => song(`b${i}`, '乙'));
  const taste = input({ tracks: a, favorites: new Set(a.map(track => track.id)), followed: [follow('乙')] });
  const mix = recommendTracks([...a, ...b], taste, { ...options, limit: 6 });
  assert.equal(mix[0].artist, '甲');
  assert.equal(mix[1].artist, '乙');
  assert.ok(mix.filter(track => track.artist === '乙').length >= 2);
});

test('deduplication keeps local files and follows the automatic platform order for online copies', () => {
  const kg = song('kg-song', '甲、乙', '《同一首歌》');
  const tx = song('tx-song', '乙 / 甲', '同一首歌', 'tx');
  const taste = input({ tracks: [kg, tx], favorites: new Set([tx.id]) });
  const result = recommendTracks([kg, tx], taste, options);
  assert.equal(result.length, 1);
  assert.equal(result[0], kg);
  assert.equal(result[0].artist, '甲、乙');
  assert.equal(result[0].title, '《同一首歌》');
  assert.equal(taste.favorites.has(tx.id), true);
  assert.equal(taste.tracks[1], tx);
  const local = { ...kg, id: 'my-file', source: 'local' as const, platform: undefined, url: 'file:///my-music.mp3' };
  assert.equal(recommendTracks([kg, tx, local], taste, options)[0], local);
  const wy = { ...tx, id: 'liked-wy', platform: 'wy' as const };
  assert.equal(recommendTracks([kg, wy], input({ tracks: [wy], favorites: new Set([wy.id]) }), options)[0], kg);
  const kw: Track = { ...kg, id: 'kw-song', platform: 'kw' };
  assert.equal(recommendTracks([kg, wy, kw], input({ tracks: [kg], favorites: new Set([kg.id]) }), options)[0], kw);
  assert.equal(recommendTracks([kw, kg, local], taste, options)[0], local);
});

test('explicit DJ, remix and cover versions are strongly downranked while live versions receive a smaller penalty', () => {
  const tracks = [song('dj', '甲', '年轮 (DJ版)'), song('remix', '甲', '年轮 (Remix)'), song('cover', '甲', '年轮（翻唱版）'), song('live', '甲', '年轮 (Live)'), song('studio', '甲', '年轮')];
  const result = recommendTracks(tracks, input({ followed: [follow('甲')] }), options);
  assert.equal(result[0].id, 'studio');
  assert.equal(result[1].id, 'live');
  assert.equal(result.length, 5);
});

test('recording versions and actual different singers remain separate; artists are never substituted', () => {
  const tracks = [song('studio', '张碧晨', '年轮'), song('live', '张碧晨', '年轮 (Live)'), song('other', '汪苏泷', '年轮')];
  const result = recommendTracks(tracks, input({ followed: [follow('张碧晨')] }), options);
  assert.equal(result.length, 3);
  assert.ok(result.includes(tracks[1]));
  assert.ok(result.includes(tracks[2]));
  assert.ok(result.every(track => tracks.includes(track)));
});

test('recommendations choose a full Kuwo recording and exclude snippets, instrumentals, ringtones and previews', () => {
  const excluded = ['年轮（片段）', '年轮伴奏', '年轮铃声', '年轮剪辑', '年轮试听', 'Song (Karaoke)', 'Song (Instrumental)', 'Song Preview', 'Song Clip', 'Song Snippet'].map((title, i) => song(`bad-${i}`, '甲', title));
  const kuwo = song('kw', '甲', '年轮', 'kw'), full = song('full', '甲', '年轮'), clipboard = song('clipboard', '甲', 'Clipboard');
  const tracks = [...excluded, kuwo, full, clipboard];
  const result = recommendTracks(tracks, input({ tracks, favorites: new Set(tracks.map(track => track.id)) }), options);
  assert.deepEqual(new Set(ids(result)), new Set(['kw', 'clipboard']));
});

test('daily exploration is deterministic, input-order independent, and rotates equal candidates without overcoming affinity', () => {
  const tracks = Array.from({ length: 24 }, (_, i) => song(`song-${i}`, '甲'));
  const taste = input({ followed: [follow('甲')] });
  const first = ids(recommendTracks(tracks, taste, { daySeed: 'day-one', limit: 8 }));
  assert.deepEqual(ids(recommendTracks(tracks, taste, { daySeed: 'day-one', limit: 8 })), first);
  assert.deepEqual(ids(recommendTracks([...tracks].reverse(), taste, { daySeed: 'day-one', limit: 8 })), first);
  assert.notDeepEqual(ids(recommendTracks(tracks, taste, { daySeed: 'day-two', limit: 8 })), first);
  const other = song('unrelated', '乙');
  for (const daySeed of ['day-one', 'day-two', 'day-three']) assert.equal(recommendTracks([other, tracks[0]], taste, { daySeed })[0], tracks[0]);
  const followed = Array.from({ length: 12 }, (_, i) => follow(`歌手${i}`));
  assert.notDeepEqual(recommendationArtists(input({ followed }), { daySeed: 'one' }), recommendationArtists(input({ followed }), { daySeed: 'two' }));
});

test('ranking and the compatibility wrapper preserve caller arrays, sets, metadata and limits', () => {
  const tracks = [song('a'), song('b', '乙'), song('c', '丙')];
  tracks.forEach(Object.freeze); Object.freeze(tracks);
  const favorites = new Set(['a']), history = ['b'], followed = [follow('甲')];
  const before = JSON.stringify({ tracks, history, followed });
  assert.equal(personalMix(tracks, favorites, history, followed, 2).length, 2);
  assert.equal(recommendTracks(tracks, input(), { limit: -1 }).length, 0);
  assert.equal(recommendTracks(tracks, input(), { limit: 1.9 }).length, 1);
  assert.equal(JSON.stringify({ tracks, history, followed }), before);
  assert.deepEqual([...favorites], ['a']);
});

test('fingerprints round-trip JSON and defensively reject damaged or oversized persisted stamps', () => {
  const stamp = recommendationFingerprint(input(), { now: new Date(2026, 10, 9, 23, 59).getTime() });
  assert.equal(stamp.day, '2026-11-09');
  assert.equal(stamp.version, RECOMMENDATION_VERSION);
  assert.deepEqual(decodeRecommendationFingerprint(JSON.stringify(stamp)), stamp);
  assert.equal(shouldRefreshRecommendations({ ...stamp, version: stamp.version - 1 }, stamp), true);
  assert.notEqual(decodeRecommendationFingerprint(stamp)?.history, stamp.history);
  for (const bad of [null, '', 'null', '{', ' '.repeat(20_000), [], {}, { ...stamp, history: null }, { ...stamp, version: '1' }, { ...stamp, history: ['bad'] }, { ...stamp, day: '' }]) {
    assert.equal(decodeRecommendationFingerprint(bad), null);
    assert.equal(shouldRefreshRecommendations(bad, stamp), true);
  }
  assert.doesNotThrow(() => recommendationFingerprint(input(), { now: Infinity }));
});

test('follows, likes, version and date changes refresh immediately; ordering and avatar edits do not', () => {
  const tracks = [song('a'), song('b', '乙')];
  const taste = input({ tracks, favorites: new Set(['a', 'b']), followed: [follow('甲'), follow('乙')] });
  const stamp = recommendationFingerprint(taste, options);
  const same = recommendationFingerprint({ ...taste, favorites: new Set(['b', 'a']), followed: [...taste.followed].reverse().map(artist => ({ ...artist, image: 'new-picture' })) }, options);
  assert.equal(shouldRefreshRecommendations(stamp, same), false);
  assert.equal(shouldRefreshRecommendations(stamp, recommendationFingerprint({ ...taste, favorites: new Set(['a']) }, options)), true);
  assert.equal(shouldRefreshRecommendations(stamp, recommendationFingerprint({ ...taste, followed: [follow('甲')] }, options)), true);
  assert.equal(shouldRefreshRecommendations(stamp, { ...stamp, day: 'next-day' }), true);
  assert.equal(shouldRefreshRecommendations({ ...stamp, version: RECOMMENDATION_VERSION + 1 }, stamp), true);
});

test('the default date changes at device-local midnight, with daySeed available for deterministic overrides', () => {
  const before = recommendationFingerprint(input(), { now: new Date(2026, 10, 9, 23, 59, 59).getTime() });
  const after = recommendationFingerprint(input(), { now: new Date(2026, 10, 10, 0, 0, 0).getTime() });
  assert.equal(before.day, '2026-11-09');
  assert.equal(after.day, '2026-11-10');
  assert.equal(shouldRefreshRecommendations(before, after), true);
});

test('three newly listened recordings accumulate against the last successful stamp, not every single play', () => {
  const tracks = ['a', 'b', 'c', 'x', 'y', 'z'].map(id => song(id));
  const taste = input({ tracks, history: ['a', 'b', 'c'] });
  const stamp = recommendationFingerprint(taste, options);
  const current = (history: string[]) => recommendationFingerprint({ ...taste, history }, options);
  assert.equal(shouldRefreshRecommendations(stamp, current(['a', 'b', 'c'])), false);
  assert.equal(shouldRefreshRecommendations(stamp, current(['x', 'a', 'b', 'c'])), false);
  assert.equal(shouldRefreshRecommendations(stamp, current(['y', 'x', 'a', 'b', 'c'])), false);
  assert.equal(shouldRefreshRecommendations(stamp, current(['z', 'y', 'x', 'a', 'b', 'c'])), true);
  assert.equal(shouldRefreshRecommendations(stamp, current(['a', 'y', 'x', 'b', 'c'])), true);
});

test('moving existing recordings to the front can trigger a refresh, while source duplicates cannot inflate listening', () => {
  const tracks = ['a', 'b', 'c', 'd', 'e'].map(id => song(id));
  const taste = input({ tracks, history: ['a', 'b', 'c', 'd', 'e'] });
  const stamp = recommendationFingerprint(taste, options);
  assert.equal(shouldRefreshRecommendations(stamp, recommendationFingerprint({ ...taste, history: ['b', 'a', 'c', 'd', 'e'] }, options)), false);
  assert.equal(shouldRefreshRecommendations(stamp, recommendationFingerprint({ ...taste, history: ['d', 'c', 'b', 'a', 'e'] }, options)), true);
  const copied = song('a-wy', '甲', 'a', 'wy');
  const duplicate = recommendationFingerprint({ ...taste, tracks: [...tracks, copied], history: ['a-wy', 'a', 'b', 'c', 'd', 'e'] }, options);
  assert.equal(shouldRefreshRecommendations(stamp, duplicate), false);
});

test('refresh history is bounded and ignores plays older than its retained window', () => {
  const tracks = Array.from({ length: 105 }, (_, i) => song(`song${i}`));
  const taste = input({ tracks, history: tracks.slice(0, 100).map(track => track.id) });
  const stamp = recommendationFingerprint(taste, options);
  assert.equal(stamp.history.length, 100);
  assert.equal(shouldRefreshRecommendations(stamp, recommendationFingerprint({ ...taste, history: tracks.map(track => track.id) }, options)), false);
});
