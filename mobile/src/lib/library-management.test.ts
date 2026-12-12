import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Library, mergeRecords, migrateLibrary, parseBackup, selectLibrary, Track, writeRecord, writeRecords } from './model';
import { libraryBackup, playlistBackup, removeLibraryTracks, removePlaylistTracks, reorderPlaylist, undoLibraryChange, updatePlaylistDetails } from './library-management';

const empty: Library = { version: 2, records: [], history: [] };
const track = (id: string): Track => ({ id, title: id, artist: '歌手', album: '专辑', duration: 48, cover: 'coast', source: 'local' });
function seed() {
  let lib = writeRecords(empty, ['a', 'b', 'c', 'd'].map(id => ({ kind: 'track', id, data: { ...track(id) } })), 1);
  lib = writeRecord(lib, 'playlist', 'list', { id: 'list', name: '整理', description: '', cover: 'coast', trackIds: ['a', 'b', 'c'] }, false, 1);
  return writeRecord({ ...lib, history: ['b', 'a'] }, 'favorite', 'b', { trackId: 'b' }, false, 1);
}
test('saving a draft changes only edited fields of the latest live playlist', () => {
  const before = seed(), draft = selectLibrary(before.records).playlists[0];
  const synced = writeRecord(before, 'playlist', draft.id, {
    ...draft, description: '平板上的简介', cover: 'forest', trackIds: ['d', 'a'],
  }, false, 10, 'tablet');
  const edited = { name: '手机上的名字', description: draft.description, cover: draft.cover };
  const saved = updatePlaylistDetails(synced, draft, edited, 20, 'phone');
  const playlist = selectLibrary(saved.records).playlists[0];
  assert.equal(playlist.name, edited.name);
  assert.equal(playlist.description, '平板上的简介');
  assert.equal(playlist.cover, 'forest');
  assert.deepEqual(playlist.trackIds, ['d', 'a']);
  const deleted = writeRecord(synced, 'playlist', draft.id, {}, true, 21);
  assert.throws(() => updatePlaylistDetails(deleted, draft, edited, 22), /已不存在/);
});
test('full backup of a large library fits the file importer and retains playlist clocks', () => {
  const trackIds = Array.from({ length: 3000 }, (_, i) => `song-${i}`);
  const library = migrateLibrary({ version: 1, history: [], records: Array.from({ length: 25 }, (_, i) => ({
    id: `playlist:p${i}`, kind: 'playlist', updatedAt: 1, deleted: false,
    data: { id: `p${i}`, name: '歌单', description: '', cover: 'coast', trackIds },
  })) });
  const records = parseBackup(libraryBackup(library));
  assert.deepEqual(records, mergeRecords(library.records));
});
test('batch library deletion cleans playlist references, favorites and history; undo preserves later additions and edits', () => {
  const before = seed(), result = removeLibraryTracks(before, ['b', 'c'], 10);
  const deleted = selectLibrary(result.library.records);
  assert.deepEqual(deleted.tracks.map(t => t.id), ['a', 'd']);
  assert.deepEqual(deleted.playlists[0].trackIds, ['a']); assert.equal(deleted.favorites.size, 0); assert.deepEqual(result.library.history, ['a']);
  let later = writeRecord(result.library, 'playlist', 'list', { ...deleted.playlists[0], name: '随后改名', trackIds: ['d', 'a'] }, false, 20);
  later = undoLibraryChange(later, result.undo, 'unused', 30);
  const restored = selectLibrary(later.records);
  assert.deepEqual(restored.playlists[0].trackIds, ['d', 'a', 'b', 'c']); assert.equal(restored.playlists[0].name, '随后改名');
  assert.equal(restored.favorites.has('b'), true); assert.equal(restored.tracks.length, 4);
  assert.equal(before.records.find(r => r.id === 'track:b')?.deleted, false);
});
test('removing playlist membership keeps music and undo merges without erasing a concurrent add', () => {
  const before = seed(), result = removePlaylistTracks(before, 'list', ['b'], 10);
  const playlist = selectLibrary(result.library.records).playlists[0];
  assert.equal(selectLibrary(result.library.records).tracks.length, 4);
  const later = writeRecord(result.library, 'playlist', 'list', { ...playlist, trackIds: ['a', 'd', 'c'] }, false, 20);
  const restored = undoLibraryChange(later, result.undo, 'unused', 30);
  assert.deepEqual(selectLibrary(restored.records).playlists[0].trackIds, ['a', 'd', 'b', 'c']);
});
test('playlist undo uses a new identity and remains present after the old deletion returns from sync', () => {
  const before = seed(), playlist = selectLibrary(before.records).playlists[0];
  const deleted = writeRecord(before, 'playlist', 'list', {}, true, 10);
  const restored = undoLibraryChange(deleted, { label: '', tracks: [], memberships: [], playlist }, 'restored', 20);
  const merged = mergeRecords(restored.records, deleted.records);
  assert.deepEqual(selectLibrary(merged).playlists.map(p => p.id), ['restored']);
  assert.deepEqual(selectLibrary(merged).playlists[0].trackIds, playlist.trackIds);
});
test('reorder persists after backup roundtrip; single playlist export excludes unrelated data', () => {
  const lib = reorderPlaylist(seed(), 'list', 'c', 0, 10);
  const backup = playlistBackup(lib, 'list'), records = parseBackup(backup);
  assert.deepEqual(selectLibrary(records).playlists[0].trackIds, ['c', 'a', 'b']);
  assert.deepEqual(selectLibrary(records).tracks.map(t => t.id), ['a', 'b', 'c']);
  assert.equal(records.some(r => r.kind === 'favorite' || r.kind === 'playback'), false);
});
test('a batch with an invalid final track leaves the input unchanged', () => {
  const before = seed(), original = JSON.stringify(before);
  assert.throws(() => writeRecords(before, [{ kind: 'track', id: 'valid', data: { ...track('valid') } }, { kind: 'track', id: 'bad', data: { ...track('bad'), title: '' } }], 10));
  assert.equal(JSON.stringify(before), original);
});
test('deleting and undoing all 3000 playlist members restores their full order in one transaction', () => {
  const ids = Array.from({ length: 3000 }, (_, i) => `large-${i}`);
  let before = writeRecords(empty, ids.map(id => ({ kind: 'track', id, data: { ...track(id) } })), 1);
  before = writeRecord(before, 'playlist', 'large', { id: 'large', name: '大歌单', description: '', cover: 'coast', trackIds: ids }, false, 1);
  const result = removeLibraryTracks(before, ids, 10);
  const restored = selectLibrary(undoLibraryChange(result.library, result.undo, 'unused', 20).records);
  assert.equal(restored.tracks.length, ids.length); assert.deepEqual(restored.playlists[0].trackIds, ids);
});
