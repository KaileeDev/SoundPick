import type { Track } from './model';

/** Keep the curator's order even if the catalogue is sorted differently or a file was removed. */
export function tracksInOrder(tracks: readonly Track[], ids: readonly string[]): Track[] {
  if (!ids.length) return [];
  const indexed = new Map<string, Track>();
  for (const track of tracks) indexed.set(track.id, track);
  const result: Track[] = [];
  for (const id of ids) {
    const track = indexed.get(id);
    if (track) {
      result.push(track);
      indexed.delete(id);
    }
  }
  return result;
}

const normalize = (text: string) => text.normalize('NFKC').toLowerCase();
export function libraryTerms(query: string): string[] {
  return normalize(query).trim().split(/\s+/).filter(Boolean);
}
export function matchesLibraryText(text: string, terms: readonly string[]): boolean {
  if (!terms.length) return true;
  const normalized = normalize(text);
  return terms.every(term => normalized.includes(term));
}

// Tracks are immutable records. Index a song only on first search and release it with its record.
const searchIndex = new WeakMap<Track, string>();
export function searchLibraryTracks(tracks: Track[], query: string): Track[] {
  const terms = libraryTerms(query);
  if (!terms.length) return tracks;
  return tracks.filter(track => {
    const cached = searchIndex.get(track);
    const text = cached ?? normalize([track.title, track.artist, track.album].join(' '));
    if (cached === undefined) searchIndex.set(track, text);
    return terms.every(term => text.includes(term));
  });
}

export function trackSummary(tracks: readonly Track[]): string {
  let total = 0;
  for (const track of tracks) {
    if (!Number.isFinite(track.duration) || track.duration <= 0) return `${tracks.length} 首`;
    total += track.duration;
  }
  if (!total) return '0 首';
  const minutes = Math.floor(total / 60), hours = Math.floor(minutes / 60);
  const duration = hours ? `${hours} 小时${minutes % 60 ? ` ${minutes % 60} 分钟` : ''}` :
    minutes ? `${minutes} 分钟${Math.floor(total % 60) ? ` ${Math.floor(total % 60)} 秒` : ''}` :
    `${Math.max(1, Math.floor(total))} 秒`;
  return `${tracks.length} 首 · ${duration}`;
}
