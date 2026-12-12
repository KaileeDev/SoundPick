/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Track } from './model';
import { libraryTerms, matchesLibraryText, searchLibraryTracks, tracksInOrder, trackSummary } from './library-browse';

function song(id: string, attributes: Partial<Track> = {}): Track {
  return { id, title: '夏天 ' + id, artist: 'Blue Sky', album: '日光', source: 'local', cover: 'coast', duration: 48, ...attributes };
}

test('10,000 tracks resolve the requested order, ignoring stale and duplicate IDs without modifying the library', () => {
  const all = Array.from({ length: 10_000 }, (_, i) => song(String(i)));
  const ids = all.map(item => item.id).reverse();
  const result = tracksInOrder(all, ['missing', ...ids, 'missing', '9999']);
  assert.deepEqual(result.map(item => item.id), ids);
  assert.equal(result[0], all[9999]);
  assert.equal(result[9999], all[0]);
  assert.deepEqual(tracksInOrder(all, []), []);
  assert.deepEqual(searchLibraryTracks(result, '日光 9999 BLUE'), [all[9999]]);
  assert.equal(searchLibraryTracks(result, '   '), result);
});

test('library search folds width and case, preserves punctuation and matches every word in any order', () => {
  const studio = song('a', { title: 'Ｏｃｅａｎ ＋ 风', album: '海风' });
  const live = song('b', { title: 'Ocean（Live）', album: '海风' });
  const all = [studio, live];
  assert.deepEqual(searchLibraryTracks(all, '  海风\tBlue　oCeAN '), all);
  assert.deepEqual(searchLibraryTracks(all, 'Ocean +'), [studio]);
  assert.deepEqual(searchLibraryTracks(all, '海风（Live）'), []);
  assert.deepEqual(searchLibraryTracks(all, '（LIVE） blue'), [live]);
  assert.deepEqual(searchLibraryTracks([{ ...studio, title: '春天' }], 'ocean'), []);
  assert.ok(matchesLibraryText('风 和 LIGHT', libraryTerms('LiＧＨＴ 风')));
});

test('duration summary never implies a known total when a track lacks a duration', () => {
  assert.equal(trackSummary([]), '0 首');
  assert.equal(trackSummary([song('a')]), '1 首 · 48 秒');
  assert.equal(trackSummary([song('a'), song('b')]), '2 首 · 1 分钟 36 秒');
  assert.equal(trackSummary([song('a', { duration: 3600 })]), '1 首 · 1 小时');
  assert.equal(trackSummary([song('a'), song('b', { duration: 0 })]), '2 首');
  assert.equal(trackSummary([song('a', { duration: NaN })]), '1 首');
});
