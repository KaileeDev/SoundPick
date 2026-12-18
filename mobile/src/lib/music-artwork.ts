import { artistNames } from './music-profile';
import { lookupRecordingPage } from './recording-lookup';
import { fetchNeteaseCovers, isNeteaseArtworkURL, neteaseArtworkURL } from './netease-artwork';

export type ArtworkRequest = { kind: 'artist'; name: string } | { kind: 'album'; name: string; artist: string; neteaseId?: string };
const replacements: Record<string, string> = { 張: '张', 國: '国', 榮: '荣', 鄧: '邓', 陳: '陈', 奕: '奕', 學: '学', 傑: '杰', 倫: '伦', 樂: '乐', 愛: '爱' };
export const artworkName = (value: string) => value.normalize('NFKC').replace(/\s*[（(][^()（）]*[)）]\s*$/, '').replace(/[張國榮鄧陳奕學傑倫樂愛]/g, c => replacements[c]).toLocaleLowerCase().replace(/[\s·.\-]/g, '').replace(/^gem(?=邓紫棋$)/, '');
const mid = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9]{5,40}$/.test(value) ? value : '';
export const artworkSongName = (name: string) => name.normalize('NFKC').replace(/[-—].*(?:主题曲|片头曲|片尾曲|插曲)$/, '').replace(/\s*\([^()]*\)\s*$/, suffix => /live|remix|dj|伴奏|翻唱|现场|片段/i.test(suffix) ? suffix : '').toLocaleLowerCase().replace(/[\s·.\-]/g, '');
export function artworkKey(request: ArtworkRequest): string {
  if (request.kind === 'artist') return `artist:${artworkName(request.name)}:`;
  return request.neteaseId ? `album:wy:${request.neteaseId}` : `album:v2:${artworkSongName(request.name)}:${artworkName(request.artist)}`;
}
class ArtworkDataError extends Error {}
export function isMusicArtworkURL(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || value.length > 2048) return false;
    return isNeteaseArtworkURL(url)
      || url.hostname === 'y.gtimg.cn' && /^\/music\/photo_new\/T00[12]R500x500M000[a-zA-Z0-9]+\.jpg$/.test(url.pathname)
      || ['imge.kugou.com', 'imgessl.kugou.com'].includes(url.hostname) && /^\/stdmusic\/\d+\/[a-zA-Z0-9/_-]+\.(?:jpg|png|webp)$/i.test(url.pathname)
      || url.hostname === 'singerimg.kugou.com' && /^\/uploadpic\/softhead\/\d+\/[a-zA-Z0-9/_-]+\.(?:jpg|png|webp)$/i.test(url.pathname);
  } catch { return false; }
}
const sameArtists = (expected: string, actual: string[]) => {
  const wanted = [...new Set(artistNames(expected).map(artworkName))];
  const found = [...new Set(actual.map(artworkName))];
  return wanted.length > 0 && wanted.length === found.length && wanted.every(name => found.includes(name));
};
type ObjectValue = Record<string, unknown>;
const object = (value: unknown): ObjectValue => value && typeof value === 'object' && !Array.isArray(value) ? value as ObjectValue : {};

// Only use catalogue CDNs for system requests. Local files are resolved from
// bundled asset IDs in the player, never from a track's imported file URL.
export function appleCoverURL(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  if (/^data:image\/jpeg;base64,[a-zA-Z0-9+/=]{1,12000}$/.test(value)) return value;
  if (!value.startsWith('https://') || value.length > 2048) return;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.port) return;
    if (isMusicArtworkURL(value)) return neteaseArtworkURL(value) ?? value;
    if (/^img[1-4]\.kuwo\.cn$/.test(url.hostname) &&
        /^\/star\/albumcover\/\d{2,4}\/(?:[\w-]+\/)*[\w-]+\.(?:jpe?g|png|webp)$/i.test(url.pathname)) return value;
    if (/^(?:cdn|img|d)[0-9]*\.(?:musicapp\.)?migu\.cn$/.test(url.hostname) &&
        /\.(?:jpe?g|png|webp)$/i.test(url.pathname)) return value;
  } catch { /* Keep the media session even if a cover is malformed. */ }
}

// A song search often returns an album instead of the requested portrait.
// Search the artist catalogue directly and never use a collaborator's photo.
async function artistPortrait(name: string, fetchImpl: typeof fetch, excluded: readonly string[]) {
  const wanted = artworkName(name);
  if (!wanted) return '';
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 3000);
  try {
    const result = await fetchImpl('https://music.163.com/api/search/get/web?s=' + encodeURIComponent(name) + '&type=100&limit=6&offset=0',
      { credentials: 'omit', signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!result.ok || Number(result.headers.get('content-length')) > 128 * 1024) return '';
    const raw = await result.text();
    if (raw.length > 128 * 1024 || controller.signal.aborted) return '';
    const data = object(JSON.parse(raw)), artists = object(data.result).artists;
    if (data.code !== 200 || !Array.isArray(artists)) return '';
    const match = artists.slice(0, 6).map(object).find(a => typeof a.name === 'string' && artworkName(a.name) === wanted);
    if (!match) return '';
    for (const image of [match.img1v1Url, match.picUrl]) {
      const url = neteaseArtworkURL(image);
      if (url && !excluded.includes(url)) return url;
    }
  } catch { /* Retain QQ and Kugou recovery for errors and missing portraits. */ }
  finally { clearTimeout(timer); }
  return '';
}

/** Public artwork metadata only; no media URL resolution or source-script execution. */
export async function fetchMusicArtwork(request: ArtworkRequest, fetchImpl: typeof fetch = fetch, excluded: readonly string[] = []): Promise<string> {
  if (request.kind === 'album' && request.neteaseId) {
    const cover = (await fetchNeteaseCovers([request.neteaseId], fetchImpl)).get(request.neteaseId) ?? '';
    return excluded.includes(cover) ? '' : cover;
  }
  if (!request.name.trim() || request.name.length > 120) return '';
  if (request.kind === 'artist') {
    const portrait = await artistPortrait(request.name, fetchImpl, excluded);
    if (portrait) return portrait;
  }
  const query = request.kind === 'artist' ? request.name : `${request.name} ${artistNames(request.artist)[0] || ''}`.slice(0, 120);
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetchImpl(`https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&w=${encodeURIComponent(query)}&p=1&n=8`, { signal: controller.signal });
    if (!response.ok) throw new Error('封面资料暂时不可用');
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > 512 * 1024) throw new ArtworkDataError('封面资料过大');
    const text = await response.text();
    if (text.length > 512 * 1024) throw new ArtworkDataError('封面资料过大');
    const body = object(JSON.parse(text));
    if (body.code !== 0) throw new Error('封面资料暂时不可用');
    const rows = object(object(body.data).song).list;
    if (!Array.isArray(rows)) throw new Error('封面资料暂时不可用');
    for (const raw of rows.slice(0, 8)) {
      const row = object(raw), singers = Array.isArray(row.singer) ? row.singer.map(object) : [];
      if (request.kind === 'artist') {
        const singer = singers.find(s => typeof s.name === 'string' && artworkName(s.name) === artworkName(request.name));
        const id = mid(singer?.mid);
        const url = id ? `https://y.gtimg.cn/music/photo_new/T001R500x500M000${id}.jpg` : '';
        if (url && !excluded.includes(url)) return url;
      } else {
        const title = row.songname ?? row.title;
        if (typeof title !== 'string' || artworkSongName(title) !== artworkSongName(request.name)) continue;
        const actual = singers.flatMap(s => typeof s.name === 'string' ? [s.name] : []);
        if (!sameArtists(request.artist, actual)) continue;
        const id = mid(row.albummid ?? object(row.album).mid);
        const url = id ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${id}.jpg` : '';
        if (url && !excluded.includes(url)) return url;
      }
    }
  } catch (error) {
    if (error instanceof ArtworkDataError) throw error;
  } finally { clearTimeout(timer); }
  // A metadata miss or an unavailable QQ endpoint must not strand the image.
  // Reuse the catalogue adapter and require the same recording/artist identity.
  const fallbackController = new AbortController(), fallbackTimer = setTimeout(() => fallbackController.abort(), 5000);
  try {
    const page = await lookupRecordingPage('kg', query, { fetchImpl, signal: fallbackController.signal });
    for (const track of page.tracks) {
      const url = track.artwork;
      if (!url || !isMusicArtworkURL(url) || excluded.includes(url)) continue;
      if (request.kind === 'artist') {
        if (new URL(url).hostname === 'singerimg.kugou.com' && sameArtists(request.name, artistNames(track.artist))) return url;
      } else if (new URL(url).hostname !== 'singerimg.kugou.com' && artworkSongName(track.title) === artworkSongName(request.name) && sameArtists(request.artist, artistNames(track.artist))) return url;
    }
  } catch { /* A missing metadata image never changes the playable recording. */ }
  finally { clearTimeout(fallbackTimer); }
  return '';
}
