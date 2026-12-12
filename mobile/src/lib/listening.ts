import type { Track } from './model';
import { playbackQueue } from './recording-identity';

export type Segment = { start: number; end: number };
export const minimumSegment = 1;
export function validSegment(segment: Segment, duration: number) {
  return Number.isFinite(segment.start) && Number.isFinite(segment.end) && Number.isFinite(duration)
    && segment.start >= 0 && segment.end <= duration && segment.end - segment.start >= minimumSegment;
}

// Internal skips reuse a queue whose aliases were already normalized on entry.
export function queueForPlayback(queue: Track[], selected: Track, incoming?: Track[]) {
  if ((!incoming?.length || incoming === queue) && queue.some(item => item.id === selected.id)) return queue;
  return playbackQueue(incoming?.length ? incoming : queue, selected);
}

// A rolling window keeps even very small queues varied without making every
// cycle identical. Give the current artist a rest if there are other choices.
export function shuffleTrack(queue: Track[], current: Track, history: string[], random = Math.random) {
  if (queue.length <= 1) return queue[0];
  const recent = new Set([current.id]);
  const avoid = Math.min(30, Math.max(1, Math.floor(queue.length * .6)), queue.length - 2);
  for (let i = history.length - 1; i >= 0 && recent.size <= avoid; i--) recent.add(history[i]);
  const available = queue.filter(item => !recent.has(item.id));
  const otherArtists = current.artist ? available.filter(item => item.artist !== current.artist) : [];
  const pool = otherArtists.length ? otherArtists : available;
  return pool[Math.floor(random() * pool.length)];
}

export function mixRandom(seed: number) {
  let value = seed;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

export type MixInput = { tracks: Track[]; history: string[]; favorites: ReadonlySet<string>; seconds: number };
/** Only caller-verified device copies enter this planner. Integer-second costs
 * round up, so the sum of declared lengths never exceeds the requested time. */
export function planListening({ tracks, history, favorites, seconds }: MixInput, random = Math.random) {
  const budget = Math.floor(Math.min(seconds, 3600));
  if (!Number.isFinite(budget) || budget < 1) return [];
  const recent = new Set(history.slice(0, 20));
  const candidates = tracks.filter(t => t.duration >= 1 && t.duration <= budget);
  const real = candidates.filter(t => t.source !== 'demo');
  const ranked = (real.length ? real : candidates).map(track => ({
    track, score: random() + (favorites.has(track.id) ? .6 : 0) - (recent.has(track.id) ? 1 : 0),
  })).sort((a, b) => b.score - a.score).slice(0, 160);
  // Bounded subset sum. Descending traversal makes each song available once.
  const path = new Int16Array(budget + 1).fill(-1);
  path[0] = 0;
  let best = 0;
  for (let i = 0; i < ranked.length && best < budget; i++) {
    const cost = Math.ceil(ranked[i].track.duration);
    for (let j = Math.min(budget, best + cost); j >= cost; j--) {
      if (path[j] === -1 && path[j - cost] >= 0) {
        path[j] = i;
        best = Math.max(best, j);
      }
    }
  }
  const chosen: Track[] = [];
  while (best > 0) {
    const track = ranked[path[best]].track;
    chosen.unshift(track);
    best -= Math.ceil(track.duration);
  }
  for (let i = 1; i < chosen.length; i++) {
    if (chosen[i].artist !== chosen[i - 1].artist) continue;
    const different = chosen.findIndex((t, j) => j > i && t.artist !== chosen[i - 1].artist);
    if (different > i) [chosen[i], chosen[different]] = [chosen[different], chosen[i]];
  }
  return chosen;
}
