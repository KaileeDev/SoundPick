/** Run from mobile with npx tsx scripts/benchmark-playback.ts. No device I/O. */
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { libraryEncoder } from '../src/lib/library-storage';
import { type Library, type Track, utf8Bytes } from '../src/lib/model';
import { PlaybackStorage, type Progress } from '../src/lib/playback-storage';

const queue: Track[] = Array.from({ length: 10_000 }, (_, i) => ({
  id: 'catalog:kw:' + i, artist: '歌手' + i % 100, title: '曲目 🎧 ' + i, album: '专辑', cover: 'coast',
  source: 'custom', platform: 'kw', duration: 200, musicInfo: { songmid: i },
}));
const library: Library = { version: 2, records: queue.map(t => ({ kind: 'track', id: 'track:' + t.id, data: { ...t }, updatedAt: 1, deleted: false })), history: [] };
const times = 25;
const median = (runs: number[]) => runs.sort((a, b) => a - b)[Math.floor(runs.length / 2)].toFixed(3);
function measure(runs: number[], action: () => string) {
  const start = performance.now();
  const text = action();
  // Force the engine to materialize any concatenated string.
  const last = text.charCodeAt(text.length - 1);
  runs.push(performance.now() - start);
  assert.equal(last, 125);
  return text;
}
async function benchmark(tracks: Track[]) {
  let text = '';
  const writer = new PlaybackStorage(async value => { text = value; }, assert.fail);
  let queueIds: string[] = [], queueTracks: Track[] = [];
  const before: number[] = [], after: number[] = [];
  for (let i = 0; i <= times; i++) {
    const state: Progress = { version: 1, currentId: queue[0].id, position: i, mode: 'order', volume: .7, historyIds: [], nextTrackId: null, lastPlayedId: queue[0].id };
    const old = measure(before, () => {
      if (i === 0) {
        const stored = new Set(tracks.map(t => t.id));
        queueIds = queue.map(t => t.id);
        queueTracks = queue.filter(t => !stored.has(t.id));
      }
      const value = JSON.stringify({ ...state, queueIds, ...(queueTracks.length ? { queueTracks } : {}), updatedAt: Date.now() });
      assert.ok(utf8Bytes(value) <= 16 * 1024 * 1024);
      return value;
    });
    const next = measure(after, () => { writer.save(tracks, queue, state); return text; });
    assert.deepEqual({ ...JSON.parse(old), updatedAt: 0 }, { ...JSON.parse(next), updatedAt: 0 });
    await Promise.resolve();
  }
  console.log('Checkpoint | known', tracks.length, '| bytes', utf8Bytes(text), '| cold ms', before.shift()!.toFixed(3), after.shift()!.toFixed(3), '| warm median ms', median(before), median(after));
}
async function main() {
  await benchmark(queue);
  await benchmark(queue.slice(0, 9000));
  const encode = libraryEncoder(), before: number[] = [], after: number[] = [];
  for (let i = 0; i <= times; i++) {
    const state = { ...library, history: [queue[i].id] };
    const old = measure(before, () => JSON.stringify(state));
    const next = measure(after, () => encode(state));
    if (i === times) assert.deepEqual(JSON.parse(old), JSON.parse(next));
  }
  console.log('Library history | cold ms', before.shift()!.toFixed(3), after.shift()!.toFixed(3), '| warm median ms', median(before), median(after));
}
void main();
