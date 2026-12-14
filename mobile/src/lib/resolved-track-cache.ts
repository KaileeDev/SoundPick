import { sourceDeadline } from './source-deadline';
import { stableJSON, Track } from './model';

const TTL = 60_000, LIMIT = 12;
type Entry = { trackId: string; url: string; expiresAt: number };

export function resolvedTrackKey(sourceId: string, track: Track, quality: string): string {
  return stableJSON({ sourceId, platform: track.platform, quality, track: { id: track.id, title: track.title, artist: track.artist, album: track.album, musicInfo: track.musicInfo } });
}

/** Only recent playback URLs live here. No audio files are fetched or persisted. */
export class ResolvedTrackCache {
  private entries = new Map<string, Entry>();
  private generation = 0;
  constructor(private now = () => Date.now()) {}

  begin() { return ++this.generation; }
  ticket() { return this.generation; }
  cancel() { this.generation++; }
  isCurrent(ticket: number) { return ticket === this.generation; }
  clear() { this.cancel(); this.entries.clear(); }
  invalidate(trackId: string) {
    this.cancel();
    for (const [key, entry] of this.entries) if (entry.trackId === trackId) this.entries.delete(key);
  }
  private expire() {
    const now = this.now();
    for (const [key, entry] of this.entries) if (entry.expiresAt <= now) this.entries.delete(key);
  }
  get(key: string, minimumLifetime = 0): string | undefined {
    this.expire();
    const entry = this.entries.get(key);
    // Near EOF a URL must survive the upcoming transition. Keep a still-usable
    // entry in the map while the speculative refresh runs or fails.
    if (!entry || entry.expiresAt - this.now() <= minimumLifetime) return undefined;
    // A hit updates eviction priority without extending the URL's lifetime.
    this.entries.delete(key); this.entries.set(key, entry);
    return entry.url;
  }
  set(key: string, trackId: string, url: string, ticket: number) {
    if (!this.isCurrent(ticket)) return;
    this.expire();
    this.entries.delete(key); this.entries.set(key, { trackId, url, expiresAt: this.now() + TTL });
    while (this.entries.size > LIMIT) this.entries.delete(this.entries.keys().next().value!);
  }
}

/** A foreground tap must not wait a full source timeout for an optional refresh.
 * Recheck the original expiry and request generation after waiting. */
export async function chooseRefreshingURL(fresh: Promise<string>, fallback: () => string | undefined, graceMs = 600) {
  let cancelTimer: (() => void) | undefined;
  try {
    const result = await Promise.race([
      fresh,
      new Promise<undefined>(resolve => { cancelTimer = sourceDeadline(() => resolve(undefined), graceMs); }),
    ]);
    if (result !== undefined) return { url: result, refreshed: true };
  } catch (error) {
    const url = fallback();
    if (!url) throw error;
    return { url, refreshed: false };
  } finally { cancelTimer?.(); }
  const url = fallback();
  return url ? { url, refreshed: false } : { url: await fresh, refreshed: true };
}
