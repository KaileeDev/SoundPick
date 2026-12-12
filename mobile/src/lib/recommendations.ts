import type { Track } from './model';
import { AUTOMATIC_PLATFORM_PRIORITY } from './catalog-search';
import { artistKey, artistNames } from './music-profile';
import type { FollowedArtist } from './music-profile';
import { decodeRecommendationFingerprint, RECOMMENDATION_HISTORY_LIMIT as HISTORY_LIMIT, RECOMMENDATION_VERSION } from './recommendation-state';
import type { RecommendationFingerprint } from './recommendation-state';

export { decodeRecommendationFingerprint, RECOMMENDATION_VERSION } from './recommendation-state';
export type { RecommendationFingerprint } from './recommendation-state';
export type RecommendationInput = {
  tracks: readonly Track[];
  favorites: ReadonlySet<string>;
  /** Newest first, as stored by Library.history. */
  history: readonly string[];
  followed: readonly FollowedArtist[];
};
export type RecommendationOptions = { limit?: number; now?: number; daySeed?: string | number };

function hash(text: string, seed = 2166136261): number {
  let value = seed;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  return value >>> 0;
}
/** Compact deterministic identifiers, not security or audio-content fingerprints. */
function digest(text: string): string {
  return hash(text).toString(16).padStart(8, '0') + hash(text, 3339675911).toString(16).padStart(8, '0');
}
function day(options: RecommendationOptions): string {
  if (options.daySeed !== undefined) return String(options.daySeed).slice(0, 128) || '0';
  const date = new Date(options.now ?? Date.now());
  const valid = Number.isFinite(date.valueOf()) ? date : new Date(0);
  return `${valid.getFullYear()}-${String(valid.getMonth() + 1).padStart(2, '0')}-${String(valid.getDate()).padStart(2, '0')}`;
}
function names(artist: string): string[] {
  const seen = new Set<string>();
  return artistNames(artist).filter(name => {
    const key = artistKey(name);
    if (!key || seen.has(key)) return false;
    seen.add(key); return true;
  });
}
function recording(track: Track): string {
  // Keep the words inside version labels: a live recording is not a studio duplicate.
  const title = track.title.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
  return `${title}:${names(track.artist).map(artistKey).sort().join('|')}`;
}
function eligible(track: Track): boolean {
  return !!track.title.trim() && !!names(track.artist).length
    && !/片段|伴奏|铃声|剪辑|试听|\b(?:karaoke|instrumental|snippet|preview|clip)\b/i.test(track.title);
}
function signals(input: RecommendationInput) {
  const tracks = new Map(input.tracks.map(track => [track.id, track]));
  const liked = new Set<string>(), recent: string[] = [], heard = new Set<string>();
  for (const id of input.favorites) { const track = tracks.get(id); if (track) liked.add(recording(track)); }
  for (const id of input.history) {
    const track = tracks.get(id);
    if (!track) continue;
    const key = recording(track);
    if (!heard.has(key)) { heard.add(key); recent.push(key); }
    if (recent.length === HISTORY_LIMIT) break;
  }
  return { tracks, liked, recent, heard };
}
function preferences(input: RecommendationInput) {
  const evidence = signals(input);
  const artists = new Map<string, { name: string; followed: boolean; likes: number; recent: number }>();
  const get = (name: string) => {
    const key = artistKey(name);
    let artist = artists.get(key);
    if (!artist) { artist = { name: name.trim(), followed: false, likes: 0, recent: 0 }; artists.set(key, artist); }
    return artist;
  };
  input.followed.forEach(artist => names(artist.name).forEach(name => { get(name).followed = true; }));
  const likedSeen = new Set<string>();
  for (const id of input.favorites) {
    const track = evidence.tracks.get(id);
    if (!track || likedSeen.has(recording(track))) continue;
    likedSeen.add(recording(track));
    const collaborators = names(track.artist);
    collaborators.forEach(name => { get(name).likes += 1 / collaborators.length; });
  }
  const recentIndex = new Map(evidence.recent.slice(0, 30).map((key, index) => [key, index]));
  const recentSeen = new Set<string>();
  for (const id of input.history) {
    const track = evidence.tracks.get(id);
    if (!track) continue;
    const key = recording(track), index = recentIndex.get(key);
    if (index === undefined || recentSeen.has(key)) continue;
    recentSeen.add(key);
    const collaborators = names(track.artist);
    collaborators.forEach(name => { get(name).recent += 16 * .94 ** index / collaborators.length; });
  }
  const affinity = new Map([...artists].map(([key, artist]) => [key, {
    name: artist.name,
    // A new like/listen can outrank an untouched follow, with diminishing repeated evidence.
    score: (artist.followed ? 12 : 0) + Math.min(48, 14 * Math.log2(1 + artist.likes)) + Math.min(40, artist.recent),
  }]));
  return { ...evidence, affinity };
}
function exploration(key: string, seed: string): number { return hash(`${seed}:${key}`) / 0xffffffff * .8; }
function boundedLimit(value: number | undefined, fallback: number, maximum: number): number {
  return value === undefined || !Number.isFinite(value) ? fallback : Math.max(0, Math.min(maximum, Math.floor(value)));
}
function sourcePreference(track: Track): number {
  if (track.source === 'local') return 30;
  const priority = AUTOMATIC_PLATFORM_PRIORITY.findIndex(platform => track.source === 'custom' && platform === track.platform);
  return priority < 0 ? 10 : 20 - priority * 3;
}

/** Names only: use the existing catalog with its exact-artist matching; never invent related artists. */
export function recommendationArtists(input: RecommendationInput, options: RecommendationOptions = {}): string[] {
  const seed = day(options);
  return [...preferences(input).affinity].sort(([keyA, a], [keyB, b]) =>
    b.score + exploration(keyB, seed) - a.score - exploration(keyA, seed) || keyA.localeCompare(keyB),
  ).slice(0, boundedLimit(options.limit, 4, 4)).map(([, artist]) => artist.name);
}

/** Rank original Track objects. Catalog artist/title metadata is never rewritten or labelled original. */
export function recommendTracks(candidates: readonly Track[], input: RecommendationInput, options: RecommendationOptions = {}): Track[] {
  const taste = preferences(input), seed = day(options), limit = boundedLimit(options.limit, 24, 100);
  const recent = new Map(taste.recent.map((key, index) => [key, index]));
  const unique = new Map<string, { track: Track; key: string; artists: string[]; score: number }>();
  for (const track of candidates) {
    if (!eligible(track)) continue;
    const key = recording(track), artists = names(track.artist).map(artistKey), index = recent.get(key);
    const affinity = Math.max(0, ...artists.map(name => taste.affinity.get(name)?.score || 0));
    const penalty = index === undefined ? 0 : index < 30 ? 5 + 13 * (1 - index / 30) : 2;
    const versionPenalty = /\bdj\b|\bremix\b|\bcover\b|翻唱|重混/i.test(track.title) ? 10 : /\blive\b|现场/i.test(track.title) ? 2 : 0;
    const score = Math.sqrt(affinity) * 4 + (taste.liked.has(key) ? 5 : 0)
      + (taste.heard.has(key) ? 0 : 7) - penalty - versionPenalty + exploration(key, seed);
    const previous = unique.get(key);
    const preference = (value: Track) => sourcePreference(value)
      + (input.favorites.has(value.id) ? 2 : taste.tracks.has(value.id) ? 1 : 0);
    const preferred = preference(track), oldPreferred = previous ? preference(previous.track) : -1;
    if (!previous || preferred > oldPreferred || preferred === oldPreferred && track.id < previous.track.id) unique.set(key, { track, key, artists, score });
  }
  const pool = [...unique.values()], result: Track[] = [], counts = new Map<string, number>();
  let previousArtists = new Set<string>();
  while (pool.length && result.length < limit) {
    const adjusted = (item: typeof pool[number]) => item.score
      - Math.max(0, ...item.artists.map(name => (counts.get(name) || 0) * 10))
      - (item.artists.some(name => previousArtists.has(name)) ? 12 : 0);
    let best = 0, bestScore = adjusted(pool[0]);
    for (let i = 1; i < pool.length; i++) {
      const score = adjusted(pool[i]);
      if (score > bestScore || score === bestScore && pool[i].key < pool[best].key) { best = i; bestScore = score; }
    }
    const next = pool.splice(best, 1)[0];
    result.push(next.track);
    next.artists.forEach(name => counts.set(name, (counts.get(name) || 0) + 1));
    previousArtists = new Set(next.artists);
  }
  return result;
}

export function recommendationFingerprint(input: RecommendationInput, options: RecommendationOptions = {}): RecommendationFingerprint {
  const evidence = signals(input);
  const followed = [...new Set(input.followed.flatMap(artist => names(artist.name).map(artistKey)))].sort();
  const liked = [...input.favorites].sort().map(id => [id, evidence.tracks.has(id) ? recording(evidence.tracks.get(id)!) : '']);
  return { version: RECOMMENDATION_VERSION, day: day(options), taste: digest(JSON.stringify({ followed, liked })), history: evidence.recent.map(digest) };
}

/** Keep the last successful stamp until regeneration succeeds, so listening changes accumulate. */
export function shouldRefreshRecommendations(previous: unknown, current: RecommendationFingerprint, options: { historyThreshold?: number } = {}): boolean {
  const before = decodeRecommendationFingerprint(previous), after = decodeRecommendationFingerprint(current);
  if (!before || !after || before.version !== after.version || before.day !== after.day || before.taste !== after.taste) return true;
  // A move-to-front history preserves the order of untouched entries. The changed prefix
  // counts distinct new/replayed recordings, even when they were already in the old history.
  const positions = new Map(before.history.map((key, index) => [key, index]));
  let bound = Infinity, changed = after.history.length;
  for (let i = after.history.length - 1; i >= 0; i--) {
    const position = positions.get(after.history[i]);
    if (position === undefined || position >= bound) break;
    bound = position; changed = i;
  }
  return changed >= boundedLimit(options.historyThreshold, 3, HISTORY_LIMIT);
}

/** Drop-in opt-in replacement; the existing music-profile.personalMix remains unchanged. */
export function personalMix(tracks: Track[], favorites: Set<string>, history: string[], followed: FollowedArtist[], limit = 24): Track[] {
  return recommendTracks(tracks, { tracks, favorites, history, followed }, { limit });
}
