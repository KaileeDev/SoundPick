import test from 'node:test';
import assert from 'node:assert/strict';
import type { Track } from './model';
import { planListening, queueForPlayback, shuffleTrack, validSegment } from './listening';

const song = (id: string, duration = 48, artist = '艺人'): Track => ({ id, title: id, album: '', artist, cover: 'coast', source: 'local', duration });
test('switches reuse the normalized 10k queue, but outside selections and explicit lists normalize', () => {
  const queue = Array.from({ length: 10000 }, (_, i) => song(String(i)));
  for (let i = 0; i < 100; i++) assert.equal(queueForPlayback(queue, queue[9999 - i]), queue);
  assert.deepEqual(queueForPlayback(queue, queue[0], [queue[0], queue[0]]), [queue[0]]);
  assert.deepEqual(queueForPlayback([], queue[0]), [queue[0]]);
});
test('shuffle avoids recent plays and prefers another artist without starving two-song lists', () => {
  const q = [song('a'), song('b'), song('c'), song('d', 50, '他人')];
  assert.equal(shuffleTrack(q, q[0], ['b'], () => 0)?.id, 'd');
  assert.equal(shuffleTrack(q, q[0], ['d','b'], () => 0)?.id, 'c');
  assert.equal(shuffleTrack(q.slice(0, 2), q[0], ['b'])?.id, 'b');
  assert.equal(shuffleTrack(q.slice(0, 1), q[0], [])?.id, 'a');
  assert.equal(shuffleTrack([], q[0], []), undefined);
});
test('a time box uses whole tracks once and can beat a greedy choice', () => {
  const input = { tracks: [song('a', 98), song('b', 80), song('c', 40), song('d', 0), song('e', NaN)], history: [], favorites: new Set<string>(), seconds: 120 };
  assert.deepEqual(planListening(input, () => 0).map(t => t.id), ['b', 'c']);
  assert.deepEqual(planListening({ ...input, seconds: 10 }), []);
  assert.deepEqual(planListening({ ...input, tracks: [song('f', 60.1), song('g', 60)] }).length, 1);
});
test('local rediscovery prefers unplayed favorites, avoids demo filler, and bounds 10k inputs', () => {
  const input = { tracks: [song('a'), song('b'), song('c'), { ...song('demo'), source: 'demo' as const }], history: ['a'], favorites: new Set(['a', 'c']), seconds: 48 };
  assert.equal(planListening(input, () => 0)[0].id, 'c');
  assert.equal(planListening({ ...input, seconds: 400 }).length, 3);
  const mix = planListening({ ...input, seconds: 3600, tracks: Array.from({ length: 10000 }, (_, i) => song(String(i), i % 360)) });
  assert.equal(new Set(mix.map(t => t.id)).size, mix.length);
  assert.equal(mix.reduce((n,t) => n + t.duration, 0), 3600);
});
test('loop limits reject impossible or too short segments', () => {
  for (const [start, end] of [[-1, 9], [2, 2.5], [0, 49], [NaN, 4], [1, Infinity]]) assert.equal(validSegment({ start, end }, 48), false);
  assert.equal(validSegment({ start: 0, end: 48 }, 48), true);
});
