/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { CatalogPage, CatalogTrack } from './catalog-search';
import { addSearchHistory, appendSearchPage, decodeSearchPreferences, DEFAULT_SEARCH, recordingVersions, selectSearchPlatform, sortSearchTracks } from './search-state';
const track = (id: number, title = '海风'): CatalogTrack => ({ id: `catalog:kw:${id}`, platform: 'kw', title, artist: id % 2 ? '乙' : '甲', album: '', duration: id, musicInfo: { songmid: String(id) } });
const page = (tracks: CatalogTrack[], hasMore = true): CatalogPage => ({ tracks, page: 2, total: 100, hasMore });

test('fresh searches and old unmarked defaults prefer Kuwo, preserving identifiable manual choices', () => {
  assert.equal(decodeSearchPreferences(null).platform, 'kw');
  assert.equal(decodeSearchPreferences('{"platform":"invalid"}').platform, 'kw');
  assert.equal(decodeSearchPreferences('{"platform":"kg","platformRevision":2}').platform, 'kw');
  assert.equal(decodeSearchPreferences('{"platform":"kw","platformRevision":2}').manualPlatform, true);
  assert.equal(decodeSearchPreferences('{"platform":"kg","platformRevision":3,"manualPlatform":true}').platform, 'kg');
  assert.equal(selectSearchPlatform('kw', ['tx', 'kg', 'wy']), 'kg');
  assert.equal(selectSearchPlatform('kw', ['tx', 'wy']), 'wy');
  assert.equal(selectSearchPlatform('kw', ['tx']), undefined);
  assert.equal(selectSearchPlatform('wy', ['kw', 'kg', 'wy']), 'wy');
});

test('page merging deduplicates overlaps and stops ignored pagination without destroying existing results', () => {
  const first = appendSearchPage([], page([track(1), track(2)]));
  assert.equal(first.tracks[0].platformSelection, undefined);
  assert.equal(appendSearchPage([], page([track(1)]), true).tracks[0].platformSelection, 'manual');
  const next = appendSearchPage(first.tracks, page([track(2), track(3)]));
  assert.deepEqual(next.tracks.map(t => t.id), ['catalog:kw:1', 'catalog:kw:2', 'catalog:kw:3']);
  assert.equal(next.hasMore, true);
  const repeated = appendSearchPage(next.tracks, page([track(1), track(2)]));
  assert.equal(repeated.stopReason, 'repeated'); assert.equal(repeated.hasMore, false);
  assert.deepEqual(repeated.tracks, next.tracks);
  assert.equal(appendSearchPage(next.tracks, page([], false)).stopReason, 'complete');
  const capped = appendSearchPage([], page(Array.from({ length: 1100 }, (_, i) => track(i))));
  assert.equal(capped.tracks.length, 1000); assert.equal(capped.stopReason, 'limit');
});

test('history deduplicates by trimmed keyword and platform, promotes recent searches and bounds storage', () => {
  const history = addSearchHistory(addSearchHistory([], ' 海风 ', 'kw', 1), '海风', 'mg', 2);
  const moved = addSearchHistory(history, '海风', 'kw', 3);
  assert.deepEqual(moved, [{ query: '海风', platform: 'kw', at: 3 }, { query: '海风', platform: 'mg', at: 2 }]);
  assert.equal(addSearchHistory(moved, ' ', 'kw'), moved);
  let lots = moved;
  for (let i = 0; i < 30; i++) lots = addSearchHistory(lots, `第${i}首`, 'kw', i);
  assert.equal(lots.length, 20); assert.equal(lots[0].query, '第29首');
  const restored = decodeSearchPreferences(JSON.stringify({ query: '海风', mode: 'online', platform: 'mg', sort: 'artist', history: [...moved, moved[0], { query: '<script>', platform: 'invalid', at: 1 }, { query: 'x', platform: 'kw', at: -1 }] }));
  assert.equal(restored.query, '海风'); assert.equal(restored.platform, 'mg'); assert.equal(restored.sort, 'artist'); assert.deepEqual(restored.history, moved);
  assert.deepEqual(decodeSearchPreferences('malformed'), DEFAULT_SEARCH);
  assert.equal(decodeSearchPreferences(JSON.stringify({ query: 'x'.repeat(121), platform: 'other', sort: 'random' })).query, '');
});

test('version tags use explicit markers and sorting keeps provider order for relevance and ties', () => {
  assert.deepEqual(recordingVersions('海风'), ['版本未标注']);
  assert.deepEqual(recordingVersions('庐州月 (纯音乐)'), ['纯音乐']);
  assert.deepEqual(recordingVersions('庐州月（纯音乐版）'), ['纯音乐']);
  assert.deepEqual(recordingVersions('我爱纯音乐'), ['版本未标注']);
  assert.deepEqual(recordingVersions('海风（Live）'), ['现场']);
  assert.deepEqual(recordingVersions('凉凉 (DJ版)'), ['DJ']);
  assert.deepEqual(recordingVersions('梦幻诛仙-DJ黑豹版'), ['DJ']);
  assert.deepEqual(recordingVersions('年轮 (Live试听版)'), ['现场', '试听/片段']);
  assert.deepEqual(recordingVersions('海风 (cover 原唱) 伴奏 Remix'), ['翻唱', '伴奏', '混音', '原版标注']);
  const tracks = appendSearchPage([], page([track(3, 'B'), track(2, 'A'), track(4, 'A')])).tracks;
  assert.equal(sortSearchTracks(tracks, 'relevance'), tracks);
  assert.deepEqual(sortSearchTracks(tracks, 'title').map(t => t.id), ['catalog:kw:2', 'catalog:kw:4', 'catalog:kw:3']);
  assert.deepEqual(sortSearchTracks(tracks, 'duration').map(t => t.duration), [2, 3, 4]);
  assert.deepEqual(tracks.map(t => t.duration), [3, 2, 4], 'sorting leaves provider relevance intact');
});
