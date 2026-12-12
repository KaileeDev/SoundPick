/** Run with npx tsx scripts/benchmark-library.ts from mobile. CPU work only. */
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { tracksInOrder } from '../src/lib/library-browse';
import { queueForPlayback } from '../src/lib/listening';
import type { Track } from '../src/lib/model';
import { playbackQueue } from '../src/lib/recording-identity';

const tracks: Track[] = Array.from({ length: 10_000 }, (_, index) => ({
  id: String(index), title: '曲目' + index, artist: '艺人' + (index % 200), album: '', duration: 180,
  source: 'custom', cover: 'coast', platform: 'wy', musicInfo: { songmid: index },
}));
const ids = tracks.map(t => t.id).reverse();
const byScan = () => ids.flatMap(id => tracks.find(t => t.id === id) || []);
const byIndex = () => tracksInOrder(tracks, ids);
const rebuild = (i: number) => playbackQueue(tracks, tracks[tracks.length - 1 - i]);
const reuse = (i: number) => queueForPlayback(tracks, tracks[tracks.length - 1 - i]);

function median(action: (i: number) => Track[], batch: number) {
  const times: number[] = [];
  for (let run = 0; run < 10; run++) {
    const start = performance.now();
    let count = 0;
    for (let i = 0; i < batch; i++) count += action(i).length;
    const elapsed = (performance.now() - start) / batch;
    assert.equal(count, tracks.length * batch);
    if (run > 0) times.push(elapsed);
  }
  return times.sort((a, b) => a - b)[4].toFixed(3);
}
assert.deepEqual(byIndex(), byScan());
assert.deepEqual(reuse(0), rebuild(0));
console.log('Playlist ms (scan / index)', median(byScan, 1), median(byIndex, 1));
console.log('Skip preparation ms (rebuild / reuse)', median(rebuild, 10), median(reuse, 10));
