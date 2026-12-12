import type { Track } from './model';
import { artistKey, artistNames } from './music-profile';

const titleKey = (value: string) => value.normalize('NFKC').toLocaleLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
function aliases(track: Track): string[] {
  const keys = [`id:${track.id}`];
  // Imported files and explicit audio links can be different performances with
  // the same tags. Only online catalogue recordings receive semantic aliases.
  if (track.source !== 'custom') return keys;
  const title = titleKey(track.title), singers = [...new Set(artistNames(track.artist).map(artistKey))].sort();
  if (title && singers.length && singers.every(name => name && !/未知|unknown|\?/.test(name))) keys.push(`song:${title}:${singers.join('|')}`);
  const hash = track.musicInfo?.hash;
  if (track.platform === 'kg' && typeof hash === 'string' && /^[a-f\d]{32}$/i.test(hash) && !/^([a-f\d])\1{31}$/i.test(hash)) keys.push(`kg-hash:${hash.toLowerCase()}`);
  const id = track.musicInfo?.songmid;
  if (track.platform && (typeof id === 'string' || typeof id === 'number') && /^[a-z\d._-]{1,100}$/i.test(String(id))) keys.push(`provider:${track.platform}:${id}`);
  return keys;
}

export function sameRecording(a: Track, b: Track): boolean {
  const known = new Set(aliases(a));
  return aliases(b).some(key => known.has(key));
}

/** Stable first-occurrence order, retaining a selected recording's real ID.
 * Union aliases also handle a hash copy bridging two metadata variants. */
export function uniqueRecordings(tracks: readonly Track[], preferredId?: string): Track[] {
  const parent = tracks.map((_, index) => index), chosen = [...tracks], owners = new Map<string, number>();
  const root = (index: number): number => {
    let head = index;
    while (parent[head] !== head) head = parent[head];
    while (parent[index] !== index) { const next = parent[index]; parent[index] = head; index = next; }
    return head;
  };
  for (let index = 0; index < tracks.length; index++) {
    for (const alias of aliases(tracks[index])) {
      const owner = owners.get(alias);
      if (owner === undefined) { owners.set(alias, index); continue; }
      const a = root(index), b = root(owner);
      if (a === b) continue;
      const first = Math.min(a, b), later = Math.max(a, b);
      if (chosen[later].id === preferredId) chosen[first] = chosen[later];
      parent[later] = first;
    }
  }
  return chosen.filter((_, index) => root(index) === index);
}

export function playbackQueue(tracks: readonly Track[], selected: Track): Track[] {
  return uniqueRecordings(tracks.some(track => track.id === selected.id) ? tracks : [...tracks, selected], selected.id);
}
