import { utf8Bytes } from './model';
import type { Track } from './model';

const MAX_IDS = 40;
const MAX_DETAIL_BYTES = 512 * 1024;
const CDN_HOST = /^p\d+\.music\.126\.net$/;

function songId(value: unknown): string {
  if (typeof value !== 'string' && !(typeof value === 'number' && Number.isSafeInteger(value))) return '';
  return /^[1-9]\d{0,19}$/.test(String(value)) ? String(value) : '';
}

export function neteaseTrackId(track?: Track): string {
  if (track?.source !== 'custom' || track.platform !== 'wy') return '';
  const catalogId = /^catalog:wy:([1-9]\d{0,19})$/.exec(track.id)?.[1];
  return catalogId || songId(track.musicInfo?.songmid);
}

export function isNeteaseArtworkURL(url: URL): boolean {
  return url.protocol === 'https:' && !url.username && !url.password && !url.port
    && url.href.length <= 2048 && CDN_HOST.test(url.hostname)
    && /^\/[a-z\d_-]+={0,2}\/\d+\.(?:jpe?g|png|webp)$/i.test(url.pathname);
}

export function neteaseArtworkURL(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return;
  try {
    const url = new URL(value.trim().replace(/^http:/i, 'https:').replace(/^\/\//, 'https://'));
    if (!isNeteaseArtworkURL(url)) return;
    // The original artwork can be several MB. Keep browse images bounded.
    url.searchParams.set('param', '400y400');
    return url.href;
  } catch { return undefined; }
}

export function neteaseCoverMetadata(track: Track): string {
  const cover = neteaseArtworkURL(track.cover);
  if (cover) return cover;
  if (/^(https:\/\/|data:image\/)/.test(track.cover)) return track.cover;
  return neteaseArtworkURL(track.musicInfo?.img) ?? track.cover;
}

type Details = { id?: unknown; album?: { picUrl?: unknown }; al?: { picUrl?: unknown } };

/** One public song-detail lookup per search page, matched only by provider ID. */
export async function fetchNeteaseCovers(values: readonly unknown[], fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<Map<string, string>> {
  const covers = new Map<string, string>();
  const ids = [...new Set(values.map(songId).filter(Boolean))].slice(0, MAX_IDS);
  if (!ids.length || signal?.aborted) return covers;
  const requested = new Set(ids), controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 2500);
  try {
    const response = await fetchImpl(`https://music.163.com/api/song/detail?ids=${encodeURIComponent(JSON.stringify(ids))}`, {
      headers: { Accept: 'application/json' }, credentials: 'omit', signal: controller.signal,
    });
    if (!response.ok || Number(response.headers.get('content-length')) > MAX_DETAIL_BYTES) return covers;
    const raw = await response.text();
    if (raw.length > MAX_DETAIL_BYTES || utf8Bytes(raw) > MAX_DETAIL_BYTES || controller.signal.aborted) return covers;
    const body = JSON.parse(raw);
    if (body?.code !== 200 || !Array.isArray(body.songs)) return covers;
    for (const row of body.songs as (Details | null)[]) {
      const id = songId(row?.id);
      if (!requested.has(id) || covers.has(id)) continue;
      const url = neteaseArtworkURL(row?.al?.picUrl) || neteaseArtworkURL(row?.album?.picUrl);
      if (url) covers.set(id, url);
    }
  } catch { /* Artwork is optional and may be unavailable even with a valid song. */ }
  finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  return covers;
}
