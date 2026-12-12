import AsyncStorage from '@react-native-async-storage/async-storage';
import { ArtworkRequest, artworkKey, fetchMusicArtwork, isMusicArtworkURL } from './music-artwork';
import { sourceFetch } from './source-http';

const KEY = 'soundpick.artwork.v1';
type Entry = { url: string; expires: number };
const entries = new Map<string, Entry>(), pending = new Map<string, Promise<string>>();
let hydration: Promise<void> | undefined, active = 0, writes = Promise.resolve();
const queue: (() => void)[] = [];
const drain = () => { while (active < 2 && queue.length) { active++; queue.shift()!(); } };
const hydrate = () => hydration ??= AsyncStorage.getItem(KEY).then(raw => {
  if (!raw || raw.length > 128 * 1024) return;
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) return;
  for (const [key, item] of parsed.slice(-160)) if (typeof key === 'string' && item && typeof item.url === 'string' && (item.url === '' || isMusicArtworkURL(item.url)) && typeof item.expires === 'number' && item.expires > Date.now()) entries.set(key, item);
}).catch(() => {});

/** Two low-priority metadata requests at once, shared by visible image components. */
export function retryMissingArtwork(request: ArtworkRequest) {
  const key = artworkKey(request);
  if (!entries.get(key)?.url) entries.delete(key);
}
export async function musicArtwork(request: ArtworkRequest, excluded: readonly string[] = []): Promise<string> {
  await hydrate();
  const key = artworkKey(request), existing = entries.get(key);
  if (existing && existing.expires > Date.now() && !excluded.includes(existing.url)) return existing.url;
  const running = pending.get(key); if (running) return running.then(url => excluded.includes(url) ? '' : url);
  const promise = new Promise<string>(resolve => {
    queue.push(() => { void fetchMusicArtwork(request, sourceFetch, excluded).catch(() => '').then(url => {
      entries.delete(key); entries.set(key, { url, expires: Date.now() + (url ? 7 * 24 * 3600_000 : 60_000) });
      while (entries.size > 160) entries.delete(entries.keys().next().value!);
      const data = JSON.stringify([...entries]);
      writes = writes.then(() => AsyncStorage.setItem(KEY, data)).catch(() => {});
      resolve(url);
    }).finally(() => { active--; pending.delete(key); drain(); }); });
    drain();
  });
  pending.set(key, promise); return promise;
}
