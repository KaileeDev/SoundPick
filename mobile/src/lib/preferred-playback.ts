import { sourceDeadline } from './source-deadline';
import { AUTOMATIC_PLATFORM_PRIORITY, CATALOG_PLATFORMS, SourcePlatform, toLibraryTrack } from './catalog-search';
import { lookupRecordingPage } from './recording-lookup';
import { artistKey, artistNames } from './music-profile';
import { stableJSON, Track } from './model';

const cancelled = () => Object.assign(new Error('播放请求已取消'), { name: 'AbortError' });
// Keep version words: a plain title must not match a Live, DJ, cover or clip.
const titleKey = (title: string) => title.normalize('NFKC').toLocaleLowerCase().replace(/[\s·.()[\]【】\-—]/g, '');
const singerKeys = (artist: string) => [...new Set(artistNames(artist).map(artistKey))].sort();
export function samePlaybackRecording(expected: Track, actual: Pick<Track, 'title' | 'artist'>): boolean {
  const wanted = singerKeys(expected.artist), found = singerKeys(actual.artist);
  return !!titleKey(expected.title) && titleKey(expected.title) === titleKey(actual.title)
    && wanted.length > 0 && wanted.length === found.length && wanted.every((name, index) => name === found[index]);
}

export function automaticPlaybackPlatforms(track: Track, supported: readonly string[]): readonly SourcePlatform[] {
  if (track.source !== 'custom' || track.platformSelection === 'manual') return [];
  const original = CATALOG_PLATFORMS.find(platform => platform.id === track.platform)?.id;
  // Existing entries from explicitly available providers outside the automatic list keep their provider.
  if (!AUTOMATIC_PLATFORM_PRIORITY.some(platform => platform === original)) return [];
  return AUTOMATIC_PLATFORM_PRIORITY.filter(platform => supported.includes(platform));
}

/** Look up each alternate's own ID and version when that provider is tried. */
export class PreferredPlaybackCatalog {
  private matches = new Map<string, { track: Track; expires: number }>();
  constructor(private now = () => Date.now()) {}
  async match(track: Track, platform: SourcePlatform, options: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {}): Promise<Track> {
    if (options.signal?.aborted) throw cancelled();
    if (track.platform === platform && track.musicInfo) return track;
    const key = stableJSON({ platform, title: track.title, artist: track.artist, duration: track.duration });
    const cached = this.matches.get(key);
    if (cached && cached.expires > this.now()) return cached.track;
    this.matches.delete(key);
    const controller = new AbortController(), abort = () => controller.abort();
    options.signal?.addEventListener('abort', abort, { once: true });
    const cancelTimer = sourceDeadline(abort, 8000);
    const name = CATALOG_PLATFORMS.find(entry => entry.id === platform)?.name;
    try {
      const result = await lookupRecordingPage(platform, `${track.title} ${track.artist}`.slice(0, 120), { signal: controller.signal, fetchImpl: options.fetchImpl });
      if (options.signal?.aborted) throw cancelled();
      const candidates = result.tracks.filter(candidate => samePlaybackRecording(track, candidate)
        && candidate.duration > 0 && !(track.duration >= 90 && candidate.duration < track.duration * .75));
      // Prefer the closest catalogue duration, then real artwork.
      candidates.sort((a, b) => (track.duration > 0 ? Math.abs(a.duration - track.duration) - Math.abs(b.duration - track.duration) : 0) || Number(!!b.artwork) - Number(!!a.artwork));
      if (!candidates.length) throw new Error(`${name}未找到同歌手、同版本的歌曲。`);
      const preferred = toLibraryTrack(candidates[0]);
      this.matches.set(key, { track: preferred, expires: this.now() + 10 * 60_000 });
      while (this.matches.size > 80) this.matches.delete(this.matches.keys().next().value!);
      return preferred;
    } finally { cancelTimer(); options.signal?.removeEventListener('abort', abort); }
  }
}
