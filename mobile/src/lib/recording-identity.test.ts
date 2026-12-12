import test from 'node:test';
import assert from 'node:assert/strict';
import type { Track } from './model';
import { playbackQueue, sameRecording, uniqueRecordings } from './recording-identity';
import { queueTrack } from './queue';

const song = (id: string, title = '素颜', artist = '许嵩、何曼婷'): Track => ({ id, title, artist, album: '同一专辑', cover: 'coast', duration: 238, source: 'custom', platform: 'kg', musicInfo: { songmid: id } });
const ids = (tracks: Track[]) => tracks.map(track => track.id);
test('catalogue order survives duplicates, collaborator order and a selected alternate ID', () => {
  const first = song('first', '清明雨上', '许嵩'), original = song('original'), last = song('last', '庐州月', '许嵩');
  const alternate = song('alternate', '素颜', '何曼婷 & 许嵩');
  const list = [first, original, last, alternate];
  assert.deepEqual(ids(uniqueRecordings(list)), ['first', 'original', 'last']);
  assert.deepEqual(ids(playbackQueue(list, alternate)), ['first', 'alternate', 'last']);
  assert.deepEqual(ids(list), ['first', 'original', 'last', 'alternate']);
});
test('a repeated Kugou audio hash bridges incomplete singer metadata without moving its first slot', () => {
  const original = song('original'), bridge = song('bridge'), incomplete = song('incomplete', '素颜', '许嵩');
  bridge.musicInfo!.hash = incomplete.musicInfo!.hash = '0123456789abcdef0123456789abcdef';
  const other = song('other', '半城烟沙', '许嵩');
  assert.deepEqual(ids(uniqueRecordings([original, other, incomplete, bridge], 'incomplete')), ['incomplete', 'other']);
});
test('different versions, singers and explicit audio files stay distinct; placeholder hashes do not join songs', () => {
  const original = song('original'), live = song('live', '素颜 (Live)'), dj = song('dj', '素颜 (DJ版)'), cover = song('cover', '素颜', '其他歌手');
  const files = ['file-a', 'file-b'].map(id => ({ ...original, id, source: 'local' as const }));
  const placeholders = [song('placeholder-a', '歌曲甲'), song('placeholder-b', '歌曲乙')];
  placeholders.forEach(track => { track.musicInfo!.hash = '0'.repeat(32); });
  const list = [original, live, dj, cover, ...files, ...placeholders];
  assert.deepEqual(ids(uniqueRecordings(list)), ids(list));
  assert.equal(sameRecording(original, song('other-id', '素颜', '何曼婷&许嵩')), true);
  assert.equal(sameRecording(original, live), false);
});
test('queue actions cannot append another ID for the current recording or make it play twice next', () => {
  const current = song('current'), duplicate = song('duplicate'), other = song('other', '庐州月', '许嵩');
  const queue = [current, other];
  assert.equal(queueTrack(queue, duplicate, current.id, 'next'), queue);
  assert.equal(queueTrack(queue, duplicate, current.id, 'end'), queue);
  assert.deepEqual(ids(queueTrack([other, current, duplicate], duplicate, other.id, 'next')), ['other', 'duplicate']);
});
