import { Track } from './model';
import { decodeRecommendationFingerprint, RecommendationFingerprint } from './recommendation-state';

export type FollowedArtist = { id: string; name: string; image: string; addedAt: number };
export type MusicProfile = { name: string; avatar: string; artists: FollowedArtist[]; mix: Track[]; generatedAt: number; recommendationStamp?: RecommendationFingerprint };
export const EMPTY_PROFILE: MusicProfile = { name: '音乐爱好者', avatar: '', artists: [], mix: [], generatedAt: 0 };
export const artistKey = (name: string) => name.normalize('NFKC').toLocaleLowerCase().replace(/[\s·.\-()（）]/g, '');
export const artistNames = (name: string) => name.split(/\s*(?:、|&|\/|,|，|;|；|\sfeat\.?\s)\s*/i).filter(Boolean);
export const matchesArtist = (track: Pick<Track, 'artist'>, name: string) => artistNames(track.artist).some(value => artistKey(value) === artistKey(name));
export function decodeProfile(raw: string | null): MusicProfile {
  if (!raw || raw.length > 2_000_000) return { ...EMPTY_PROFILE };
  try {
    const value = JSON.parse(raw);
    const image = (s: unknown) => typeof s === 'string' && s.length <= 12_100 ? s : '';
    const artists: FollowedArtist[] = [];
    for (const a of Array.isArray(value.artists) ? value.artists : []) {
      if (!a || typeof a.id !== 'string' || typeof a.name !== 'string' || !a.name.trim() || a.name.length > 100 || artists.some(b => artistKey(b.name) === artistKey(a.name))) continue;
      artists.push({ id: a.id.slice(0, 128), name: a.name.trim(), image: image(a.image), addedAt: Number.isSafeInteger(a.addedAt) ? a.addedAt : 0 });
      if (artists.length === 100) break;
    }
    const mix: Track[] = (Array.isArray(value.mix) ? value.mix : []).filter((t: Track) => t && typeof t.id === 'string' && typeof t.title === 'string' && typeof t.artist === 'string' && typeof t.cover === 'string' && ['demo', 'url', 'local', 'custom'].includes(t.source)).slice(0, 30);
    const recommendationStamp = decodeRecommendationFingerprint(value.recommendationStamp);
    return { name: typeof value.name === 'string' && value.name.trim() ? value.name.slice(0, 40) : EMPTY_PROFILE.name, avatar: image(value.avatar), artists, mix, generatedAt: Number.isSafeInteger(value.generatedAt) ? value.generatedAt : 0, ...(recommendationStamp ? { recommendationStamp } : {}) };
  } catch { return { ...EMPTY_PROFILE }; }
}

/** Taste is explicit follows + likes + recent listening; diversify rather than repeat one artist. */
export function personalMix(tracks: Track[], favorites: Set<string>, history: string[], followed: FollowedArtist[], limit = 24): Track[] {
  const affinity = new Map<string, number>();
  const scoreArtist = (name: string, points: number) => artistNames(name).forEach(n => affinity.set(artistKey(n), (affinity.get(artistKey(n)) || 0) + points));
  followed.forEach(a => scoreArtist(a.name, 12));
  tracks.filter(t => favorites.has(t.id)).forEach(t => scoreArtist(t.artist, 6));
  history.slice(0, 30).forEach((id, i) => { const t = tracks.find(t => t.id === id); if (t) scoreArtist(t.artist, 4 * (1 - i / 40)); });
  const seen = new Set<string>(), known = new Set<string>();
  const ranked = tracks.filter(t => {
    const key = `${artistKey(t.title)}:${artistKey(t.artist)}`;
    if (seen.has(t.id) || known.has(key)) return false;
    seen.add(t.id); known.add(key); return true;
  }).map((track, index) => ({ track, index, score: Math.max(0, ...artistNames(track.artist).map(a => affinity.get(artistKey(a)) || 0)) + (favorites.has(track.id) ? 3 : 0) + (!history.includes(track.id) ? 2 : 0) - (/片段|伴奏|铃声|剪辑|\bkaraoke\b|\binstrumental\b/i.test(track.title) ? 20 : /\bdj\b|\bremix\b|翻唱/i.test(track.title) ? 8 : /\blive\b|现场/i.test(track.title) ? 2 : 0) })).sort((a, b) => b.score - a.score || a.index - b.index);
  const result: Track[] = [];
  while (ranked.length && result.length < limit) {
    const previous = result.at(-1)?.artist;
    const index = Math.max(0, ranked.findIndex(item => artistKey(item.track.artist) !== artistKey(previous || '')));
    result.push(ranked.splice(index, 1)[0].track);
  }
  return result;
}
