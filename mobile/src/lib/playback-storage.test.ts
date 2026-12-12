import assert from 'node:assert/strict';
import test from 'node:test';
import { type Library, type Track, utf8Bytes } from './model';
import { libraryEncoder } from './library-storage';
import { decodePlayerSnapshot } from './playback';
import { PlaybackStorage, type Progress } from './playback-storage';

const queue: Track[] = ['a', 'b'].map(id => ({ id, title: '曲名 "🎧" ' + id, artist: '歌手', album: '专辑', cover: 'coast', source: 'demo', duration: 48 }));
const tracks = queue.slice(0, 1);
const state: Progress = { version: 1, currentId: 'a', mode: 'order', playOnce: true, nextTrackId: 'b', historyIds: [], volume: .7, position: 7 };
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0));

test('v1 checkpoints retain queue-only recordings and refresh when the library or queue changes', async () => {
  const writes: string[] = [];
  const store = new PlaybackStorage(async text => { writes.push(text); }, assert.fail);
  store.save(tracks, queue, state);
  const restored = decodePlayerSnapshot(writes[0], tracks);
  assert.deepEqual(restored?.queueTracks, [queue[1]]);
  assert.equal(restored?.nextTrackId, 'b');
  assert.equal(restored?.playOnce, true);
  await tick();
  store.save(tracks, queue, { ...state });
  assert.equal(writes.length, 1);
  store.save(queue, queue, state);
  assert.equal(JSON.parse(writes[1]).queueTracks, undefined);
  await tick();
  store.save(queue, [...queue].reverse(), { ...state, currentId: 'b', position: 16, nextTrackId: null });
  assert.deepEqual(decodePlayerSnapshot(writes[2], queue)?.queueIds, ['b', 'a']);
  assert.equal(JSON.parse(writes[2]).position, 16);
});

test('a hundred saves on slow storage retain just the in-flight write and most recent intent', async () => {
  const writes: string[] = [];
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const store = new PlaybackStorage(async text => { writes.push(text); if (writes.length === 1) await held; }, assert.fail);
  for (let i = 0; i < 100; i++) store.save(tracks, queue, { ...state, position: i });
  assert.equal(writes.length, 1);
  release(); await tick();
  assert.deepEqual(writes.map(text => JSON.parse(text).position), [0, 99]);
});

test('failed checkpoints remain retryable and the byte limit counts multi-byte characters exactly', async () => {
  let attempts = 0, bytes = 0;
  const warnings: string[] = [];
  const store = new PlaybackStorage(async text => {
    if (++attempts === 1) throw new Error('disk full');
    bytes = utf8Bytes(text);
  }, msg => warnings.push(msg));
  store.save(tracks, queue, state); await tick();
  store.save(tracks, queue, state); await tick();
  assert.equal(attempts, 2);
  const writes: string[] = [];
  for (const limit of [bytes - 1, bytes]) {
    new PlaybackStorage(async text => { writes.push(text); }, msg => warnings.push(msg), limit).save(tracks, queue, state);
  }
  assert.equal(writes.length, 1);
  assert.equal(warnings.length, 2);
});

test('history-only saves preserve the library and invalidate the cached records on an edit', () => {
  const encode = libraryEncoder();
  const library: Library = { version: 2, history: [], records: queue.map(track => ({ kind: 'track', id: 'track:' + track.id, deleted: false, data: { ...track }, updatedAt: 1 })) };
  for (const data of [library, { ...library, history: ['b'] }, { ...library, records: library.records.slice(1) }]) {
    assert.deepEqual(JSON.parse(encode(data)), data);
  }
});
