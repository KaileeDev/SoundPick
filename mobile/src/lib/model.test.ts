/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { addTrackToPlaylist, isRecord, Library, mergeRecords, parseBackup, selectLibrary, stableJSON, SyncRecord, toggleFavoriteInLibrary, utf8Bytes, writeRecord } from './model';
import { canonicalJson, chooseRecord } from '../../../server/index.mjs';
const playlist = (id = 'road', updatedAt = 100): SyncRecord => ({ id: `playlist:${id}`, kind: 'playlist', updatedAt, deleted: false, data: { id, name: '在路上', description: '', cover: 'coast', trackIds: [] } });
const empty = (): Library => ({ version: 1, records: [], history: [] });

test('client and server resolve every same-time, newer and deletion conflict identically', () => {
  const base = playlist();
  const cases = [
    { ...base, data: { ...base.data, name: 'a' } },
    { ...base, data: { ...base.data, name: 'z', extra: { '声': '音', a: 1 } } },
    { ...base, deleted: true, data: {} }, { ...base, updatedAt: 101 }, { ...base, updatedAt: 99 },
  ];
  for (const first of cases) for (const second of cases) {
    assert.deepEqual(mergeRecords([first], [second]), [chooseRecord(first, second)]);
    assert.deepEqual(mergeRecords([first], [second]), mergeRecords([second], [first]));
    assert.equal(stableJSON(first), canonicalJson(first));
  }
});
test('older backups cannot resurrect deleted playlists or favorites', () => {
  const old = playlist(), deleted = { ...old, updatedAt: 101, deleted: true, data: {} };
  const backup = parseBackup(JSON.stringify({ version: 1, records: [old] }));
  assert.deepEqual(mergeRecords([deleted], backup), [deleted]);
  assert.deepEqual(selectLibrary(mergeRecords([deleted], backup)).playlists, []);
  const liked = toggleFavoriteInLibrary(empty(), 'demo-coast', 1000);
  const unliked = toggleFavoriteInLibrary(liked, 'demo-coast', 1000);
  assert.equal(selectLibrary(mergeRecords(unliked.records, liked.records)).favorites.size, 0);
});
test('100 rapid favorite taps in one millisecond retain every toggle', () => {
  let state = empty();
  for (let i = 0; i < 100; i++) state = toggleFavoriteInLibrary(state, 'demo-coast', 1000);
  assert.equal(state.records[0].updatedAt, 1099);
  assert.equal(selectLibrary(state.records).favorites.size, 0);
  assert.equal(selectLibrary(toggleFavoriteInLibrary(state, 'demo-coast', 1000).records).favorites.has('demo-coast'), true);
});
test('rapid playlist additions accumulate and duplicates/deleted lists are unchanged', () => {
  let state: Library = { version: 1, records: [playlist()], history: [] };
  for (let i = 0; i < 100; i++) state = addTrackToPlaylist(state, 'road', `song-${i}`, 1000);
  assert.equal(addTrackToPlaylist(state, 'road', 'song-0', 1000), state);
  assert.equal(selectLibrary(state.records).playlists[0].trackIds.length, 100);
  assert.deepEqual(selectLibrary(state.records).playlists[0].trackIds.slice(0, 3), ['song-0', 'song-1', 'song-2']);
  const deleted = writeRecord(state, 'playlist', 'road', {}, true, 1000);
  assert.equal(addTrackToPlaylist(deleted, 'road', 'another-song', 1000), deleted);
});
test('local edit advances beyond remote timestamp when device clock is behind', () => {
  const state: Library = { version: 1, records: [playlist('road', 2000)], history: [] };
  const edited = writeRecord(state, 'playlist', 'road', { ...state.records[0].data, name: '新名字' }, false, 1000);
  assert.equal(edited.records[0].updatedAt, 2001);
});
test('backup validation rejects malformed, future, overlarge, prototype and mismatched records', () => {
  const invalid = ['null', '[]', '{}', '{broken', JSON.stringify({ version: 3, records: [] }), JSON.stringify({ version: 1, records: [playlist()], history: [1] }), JSON.stringify({ version: 1, records: [playlist()], unexpected: true }), ...[
    { ...playlist(), updatedAt: Date.now() + 6 * 60_000 }, { ...playlist(), updatedAt: 1.5 },
    { ...playlist(), id: 'playlist:../bad' }, { ...playlist(), extra: true },
    { ...playlist(), data: { ...playlist().data, id: 'wrong-id' } },
    { ...playlist(), data: { ...playlist().data, trackIds: [4] } },
    { ...playlist(), data: { ...playlist().data, description: 'a'.repeat(16_385) } },
    { ...playlist(), data: JSON.parse('{"__proto__":{"polluted":true}}') },
    { id: 'favorite:a', kind: 'favorite', updatedAt: 1, deleted: false, data: { trackId: 'b' } },
    { ...playlist(), id: 'track:x', kind: 'track', data: { id: 'x', title: '歌', artist: '', album: '', duration: 1, cover: 'coast', source: 'url', url: 'javascript:alert(1)' } },
  ].map(record => JSON.stringify({ version: 1, records: [record] }))];
  for (const raw of invalid) assert.throws(() => parseBackup(raw), /有效的拾音备份/);
  assert.equal(({} as { polluted?: boolean }).polluted, undefined);
});
test('valid backups retain tombstones and local track metadata', () => {
  const records: SyncRecord[] = [playlist(), { id: 'favorite:song', kind: 'favorite', updatedAt: 2, deleted: true, data: {} }, { id: 'track:song', kind: 'track', updatedAt: 2, deleted: false, data: { id: 'song', title: '本地歌曲', artist: '', album: '', duration: 0, cover: 'coast', source: 'local' } }];
  assert.deepEqual(parseBackup(JSON.stringify({ version: 1, records, history: ['song'] })), mergeRecords(records));
  assert.ok(records.every(record => isRecord(record)));
});
test('portable UTF-8 counting matches Node for Chinese, emoji and JSON strings', () => {
  for (const text of ['abc', '音心乐', '🎵', JSON.stringify({ text: '音🎧\ud800' })]) assert.equal(utf8Bytes(text), Buffer.byteLength(text));
});
