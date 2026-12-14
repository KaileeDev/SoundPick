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

const large = Array.from({ length: 620 }, (_, i) => ({ ...queue[0], id: 'extra' + i }));
const longQueue = [queue[0], ...large];
const libraryOnly = [...tracks];

test('large native queue ticks reuse a committed v1 record, explicit pause folds the tick into a new revision', async () => {
  const writes: string[] = [], positions: string[] = [];
  const store = new PlaybackStorage(async text => { writes.push(text); }, assert.fail, undefined,
    { id: () => 'rev-' + writes.length, write: async text => { positions.push(text); } });
  store.save(libraryOnly, longQueue, state); await tick();
  for (let i = 1; i <= 10; i++) {
    store.save(libraryOnly, longQueue, { ...state, position: i }, true);
    await tick();
  }
  assert.equal(writes.length, 1);
  assert.equal(positions.length, 10);
  assert.ok(positions.every(text => text.length < 128));
  const recent = positions[9];
  const restore = (base: string, pos?: string) => decodePlayerSnapshot(base, libraryOnly, new Set(), pos);
  assert.equal(restore(writes[0], recent)?.position, 10);
  assert.equal(restore(writes[0])?.position, 7);
  for (const value of ['{', 'null', 'x'.repeat(530), '-1', '1e99', '90000', '"12"']) {
    const raw = ['{', 'null'].includes(value) ? value : recent.replace('"position":10', '"position":' + value);
    assert.equal(restore(writes[0], raw)?.position, 7);
  }
  store.save(libraryOnly, longQueue, { ...state, position: 10 }); await tick();
  assert.equal(writes.length, 2);
  assert.equal(restore(writes[1])?.position, 10);
  assert.notEqual(JSON.parse(writes[0]).revision, JSON.parse(writes[1]).revision);
  store.save(libraryOnly, [...longQueue].reverse(), { ...state, position: 0 }, true); await tick();
  assert.equal(restore(writes[2], recent)?.position, 0);
  store.save(libraryOnly, longQueue, { ...state, mode: 'repeat' }, true); await tick();
  assert.equal(restore(writes[3], recent)?.mode, 'repeat');
});

test('a failed base cannot authorize partial writes, a failed tick is retried and a stale tick cannot affect v1', async () => {
  let base = '', pos = '', full = 0, small = 0, warnings = 0;
  const store = new PlaybackStorage(async text => {
    if (++full === 1) throw new Error();
    base = text;
  }, () => warnings++, undefined, { id: () => 'generation' + full, write: async text => {
    if (++small === 1) throw new Error();
    pos = text;
  } });
  for (const position of [1, 2, 3, 3]) {
    store.save(tracks, longQueue, { ...state, position }, true);
    await tick();
  }
  assert.deepEqual([full, small, warnings], [2, 2, 2]);
  assert.equal(decodePlayerSnapshot(base, tracks, new Set(), pos)?.position, 3);
  const legacy = JSON.parse(base);
  delete legacy.revision;
  assert.equal(decodePlayerSnapshot(JSON.stringify(legacy), tracks, new Set(), pos)?.position, 2);
  assert.equal(decodePlayerSnapshot(base, tracks, new Set(['a']), pos), null);
});

test('delayed base writes coalesce ticks, then invalidate position on non-clock changes', async () => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const writes: string[] = [], positions: string[] = [];
  const store = new PlaybackStorage(async text => { writes.push(text); await held; }, assert.fail, undefined,
    { id: () => String(writes.length), write: async text => { positions.push(text); } });
  for (let position = 0; position < 40; position++) store.save(tracks, longQueue, { ...state, position }, true);
  assert.deepEqual([writes.length, positions.length], [1, 0]);
  release(); await tick();
  assert.equal(JSON.parse(positions[0]).position, 39);
  store.save(tracks, longQueue, { ...state, mode: 'shuffle' }, true); await tick();
  assert.equal(writes.length, 2);
  assert.equal(decodePlayerSnapshot(writes[1], tracks, new Set(), positions[0])?.position, 7);
});
