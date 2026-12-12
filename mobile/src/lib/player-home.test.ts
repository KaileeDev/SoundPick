/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeAppearance, DEFAULT_APPEARANCE, resolvedTheme } from './appearance';
import { homeLibrary } from './home-library';
import { Library, SyncRecord, Track } from './model';
import { moveQueueTrack, queueTrack, upcomingTrack } from './queue';

const track = (id: string): Track => ({ id, title: id, artist: '', album: '', duration: 48, cover: 'coast', source: 'demo' });
const ids = (queue: Track[]) => queue.map(t => t.id);
test('artwork and audio prepare the same successor without consuming shuffle or looping a one-shot queue', () => {
  const queue = ['a', 'b', 'c'].map(track);
  assert.equal(upcomingTrack(queue, 'a', null, true, false), queue[1]);
  assert.equal(upcomingTrack(queue, 'a', 'c', false, false), queue[2]);
  assert.equal(upcomingTrack(queue, 'a', 'removed', true, false), queue[1]);
  assert.equal(upcomingTrack(queue, 'a', null, false, false), undefined);
  assert.equal(upcomingTrack(queue, 'c', null, true, true), undefined);
  assert.equal(upcomingTrack(queue, 'c', null, true, false), queue[0]);
  assert.equal(upcomingTrack([], 'missing', null, true, false), undefined);
});
test('queue insertion deduplicates, inserts immediately after current and preserves current', () => {
  const queue = ['a', 'b', 'c'].map(track);
  assert.deepEqual(ids(queueTrack(queue, track('c'), 'a', 'next')), ['a', 'c', 'b']);
  assert.deepEqual(ids(queueTrack(queue, track('d'), 'b', 'next')), ['a', 'b', 'd', 'c']);
  assert.equal(queueTrack(queue, track('a'), 'a', 'next'), queue);
  assert.equal(queueTrack(queue, track('b'), 'a', 'end'), queue);
  assert.deepEqual(ids(queue), ['a', 'b', 'c']);
});
test('empty queues accept either placement and appending does not interrupt queue order', () => {
  assert.deepEqual(ids(queueTrack([], track('a'), 'missing', 'next')), ['a']);
  assert.deepEqual(ids(queueTrack([track('a')], track('b'), 'a', 'end')), ['a', 'b']);
});
test('reordering clamps positions and never mutates the original queue', () => {
  const queue = ['a', 'b', 'c'].map(track);
  assert.deepEqual(ids(moveQueueTrack(queue, 'a', 99)), ['b', 'c', 'a']);
  assert.deepEqual(ids(moveQueueTrack(queue, 'c', -10)), ['c', 'a', 'b']);
  assert.equal(moveQueueTrack(queue, 'absent', 0), queue);
  assert.equal(moveQueueTrack(queue, 'a', NaN), queue);
  assert.deepEqual(ids(queue), ['a', 'b', 'c']);
});
test('full queues allow existing-song moves and reject further insertion atomically', () => {
  const queue = Array.from({ length: 10000 }, (_, i) => track(String(i)));
  assert.throws(() => queueTrack(queue, track('overflow'), '0', 'end'), /10,000/);
  assert.equal(queueTrack(queue, track('9999'), '0', 'next')[1].id, '9999');
  assert.equal(queue.length, 10000);
});
test('appearance restoration handles corrupt, future and invalid preferences independently', () => {
  for (const raw of [null, '{broken', 'null', JSON.stringify({ version: 2, theme: 'dark' }), ' '.repeat(2049)]) assert.deepEqual(decodeAppearance(raw), DEFAULT_APPEARANCE);
  assert.deepEqual(decodeAppearance(JSON.stringify({ version: 1, theme: 'dark', textSize: 'invalid' })), { version: 1, theme: 'dark', textSize: 'system' });
  assert.deepEqual(decodeAppearance(JSON.stringify({ version: 1, theme: 'invalid', textSize: 'larger' })), { version: 1, theme: 'light', textSize: 'larger' });
});
test('explicit theme survives system changes and system mode follows current scheme', () => {
  assert.equal(resolvedTheme('dark', 'light'), 'dark');
  assert.equal(resolvedTheme('light', 'dark'), 'light');
  assert.equal(resolvedTheme('system', 'dark'), 'dark');
  assert.equal(resolvedTheme('system', null), 'light');
});
test('home shows latest favorites, local play history and playlists while excluding deleted tracks', () => {
  const records: SyncRecord[] = ['a', 'b', 'deleted'].map(id => ({ id: `track:${id}`, kind: 'track', updatedAt: 1, deleted: id === 'deleted', data: track(id) }));
  for (const [id, updatedAt, deleted] of [['a', 10, false], ['b', 20, false], ['deleted', 30, false], ['unliked', 40, true]] as const) records.push({ id: `favorite:${id}`, kind: 'favorite', updatedAt, deleted, data: { trackId: id } });
  for (const [id, updatedAt, deleted] of [['old', 1, false], ['new', 2, false], ['gone', 3, true]] as const) records.push({ id: `playlist:${id}`, kind: 'playlist', updatedAt, deleted, data: { id, name: id, description: '', cover: 'coast', trackIds: [] } });
  const library: Library = { version: 2, records, history: ['b', 'missing', 'deleted', 'a'] };
  const view = homeLibrary(library);
  assert.deepEqual(ids(view.favorites), ['b', 'a']);
  assert.deepEqual(ids(view.recent), ['b', 'a']);
  assert.deepEqual(view.playlists.map(p => p.id), ['new', 'old']);
  assert.deepEqual(library.history, ['b', 'missing', 'deleted', 'a']);
});
