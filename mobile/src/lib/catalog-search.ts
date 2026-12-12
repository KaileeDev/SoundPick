import type { Track } from './model';
import { fetchNeteaseCovers, neteaseArtworkURL } from './netease-artwork';

/**
 * Public song metadata only. Playback is resolved separately by the user's LX script.
 * The LX musicInfo contract is documented by the official mobile SDK adapters:
 * https://github.com/lyswhut/lx-music-mobile/tree/master/src/utils/musicSdk
 * This is an independent protocol adapter, with no copied LX implementation.
 */
export type SourcePlatform = 'kw' | 'kg' | 'tx' | 'wy' | 'mg';
export const AUTOMATIC_PLATFORM_PRIORITY = ['kw', 'kg', 'wy'] as const satisfies readonly SourcePlatform[];

export type CatalogTrack = {
  id: string;
  platform: SourcePlatform;
  title: string;
  artist: string;
  album: string;
  duration: number;
  artwork?: string;
  musicInfo: Record<string, unknown>;
};

export function toLibraryTrack(track: CatalogTrack): Track {
  return { id: track.id, title: track.title, artist: track.artist || '未知艺术家', album: track.album, duration: track.duration, cover: track.artwork || 'mountain', source: 'custom', platform: track.platform, musicInfo: track.musicInfo };
}

export const CATALOG_PLATFORMS: { id: SourcePlatform; name: string }[] = [
  { id: 'kw', name: '酷我' }, { id: 'kg', name: '酷狗' },
  { id: 'wy', name: '网易云音乐' }, { id: 'tx', name: 'QQ 音乐' },
  { id: 'mg', name: '咪咕' },
];

type SearchOptions = { signal?: AbortSignal; fetchImpl?: typeof fetch; page?: number };
export type CatalogPage = { tracks: CatalogTrack[]; page: number; total: number | null; hasMore: boolean };
export const CATALOG_PAGE_SIZE = 20;
type Quality = '128k' | '320k' | 'flac' | 'flac24bit';
type QualityEntry = { type: Quality; size: string | null; hash?: string };
type JsonObject = Record<string, unknown>;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_RESULTS = 40;
const TIMEOUT_MS = 25_000;
const names = Object.fromEntries(CATALOG_PLATFORMS.map(item => [item.id, item.name]));

export class CatalogSearchError extends Error {
  constructor(
    message: string,
    readonly code: 'invalid_query' | 'network' | 'timeout' | 'response' | 'unavailable' | 'cancelled',
    readonly platform: SourcePlatform,
  ) {
    super(message);
    this.name = code === 'cancelled' ? 'AbortError' : 'CatalogSearchError';
  }
}

function object(value: unknown): JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {};
}
function list(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
function text(value: unknown, limit = 512): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const entities: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
  return String(value).replace(/<\/?(?:em|b|strong|span)(?:\s[^>]*)?>/gi, '')
    .replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (match, entity: string) => {
      const key = entity.toLowerCase();
      if (!key.startsWith('#')) return entities[key] ?? match;
      const code = key.startsWith('#x') ? Number.parseInt(key.slice(2), 16) : Number.parseInt(key.slice(1), 10);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
    }).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, limit);
}
function identifier(value: unknown): string {
  const result = text(value, 101);
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(result) ? result : '';
}
function number(value: unknown): number {
  if (typeof value !== 'number' && typeof value !== 'string') return 0;
  const result = Number(value);
  return Number.isFinite(result) && result > 0 ? result : 0;
}
function duration(value: unknown): number { return Math.min(7 * 24 * 60 * 60, Math.round(number(value))); }
function interval(seconds: number): string | null {
  return seconds ? `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}` : null;
}
function singers(value: unknown): string {
  return text(list(value).slice(0, 20).map(item => text(object(item).name)).filter(Boolean).join('、'));
}
function artwork(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  try {
    const url = new URL(value.replace('{size}', '400').replace(/^http:/i, 'https:'));
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}
function size(value: unknown): string | null {
  const bytes = number(value);
  return bytes ? `${(bytes / (1024 * 1024)).toFixed(2)} MB` : null;
}
function exceedsResponseLimit(raw: string): boolean {
  // Hermes need not provide TextEncoder. Stop counting as soon as the cap is hit.
  if (raw.length > MAX_RESPONSE_BYTES) return true;
  let bytes = 0;
  for (const char of raw) {
    const code = char.codePointAt(0)!;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (bytes > MAX_RESPONSE_BYTES) return true;
  }
  return false;
}
function quality(type: Quality, bytes: unknown, hash?: unknown): QualityEntry | undefined {
  const validHash = typeof hash === 'string' && /^[a-f\d]{32}$/i.test(hash) ? hash : undefined;
  if (hash !== undefined && !validHash) return undefined;
  if (!number(bytes) && !validHash) return undefined;
  return { type, size: size(bytes), ...(validHash ? { hash: validHash } : {}) };
}
function qualities(entries: (QualityEntry | undefined)[]): QualityEntry[] {
  return entries.filter((entry): entry is QualityEntry => entry !== undefined);
}

function track(
  platform: SourcePlatform,
  id: string,
  fields: { title: unknown; artist: unknown; album: unknown; duration: number; artwork?: unknown },
  extra: JsonObject,
  types: QualityEntry[],
): CatalogTrack | undefined {
  const title = text(fields.title);
  if (!id || !title) return undefined;
  const artist = text(fields.artist);
  const album = text(fields.album);
  const image = artwork(fields.artwork);
  return {
    id: `catalog:${platform}:${id}`, platform, title, artist, album, duration: fields.duration,
    ...(image ? { artwork: image } : {}),
    musicInfo: {
      source: platform, name: title, singer: artist, albumName: album,
      interval: interval(fields.duration), img: image ?? null, lrc: null,
      types, _types: Object.fromEntries(types.map(({ type, ...info }) => [type, info])), typeUrl: {},
      ...extra,
    },
  };
}

function kuwoArtwork(row: JsonObject): string | undefined {
  const full = artwork(row.albumpic);
  if (full) return full;
  const short = row.web_albumpic_short;
  if (typeof short !== 'string' || short.length > 512 || !/^\d{2,4}\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(short)) return;
  return 'https://img4.kuwo.cn/star/albumcover/' + short;
}
function kuwo(row: JsonObject): CatalogTrack | undefined {
  const id = identifier(text(row.MUSICRID).replace(/^MUSIC_/, ''));
  const types: QualityEntry[] = [];
  const bitrates: Record<string, Quality> = { '128': '128k', '320': '320k', '2000': 'flac', '4000': 'flac24bit' };
  for (const entry of text(row.N_MINFO, 8192).split(';')) {
    const bitrate = /(?:^|,)bitrate:(\d+)(?:,|$)/.exec(entry)?.[1];
    const type = bitrates[bitrate ?? ''];
    if (!type || types.some(item => item.type === type)) continue;
    types.push({ type, size: /(?:^|,)size:([\d.]+(?:mb|kb|gb))(?:,|$)/i.exec(entry)?.[1] ?? null });
  }
  return track('kw', id, {
    title: row.SONGNAME ?? row.NAME, artist: row.ARTIST, album: row.ALBUM,
    duration: duration(row.DURATION), artwork: kuwoArtwork(row),
  }, { songmid: id, albumId: identifier(row.ALBUMID) }, types);
}

function kugou(row: JsonObject): CatalogTrack | undefined {
  const id = identifier(row.Audioid);
  const hash = typeof row.FileHash === 'string' && /^[a-f\d]{32}$/i.test(row.FileHash) ? row.FileHash : '';
  if (!hash) return undefined;
  const seconds = duration(row.Duration);
  const title = text(row.OriSongName ?? row.SongName);
  const suffix = text(row.Suffix);
  return track('kg', id, {
    title: suffix && !title.endsWith(suffix) ? `${title} ${suffix}` : title, artist: singers(row.Singers) || row.SingerName,
    album: row.AlbumName, duration: seconds, artwork: row.AlbumImage || row.Image,
  }, { songmid: Number.isSafeInteger(Number(id)) ? Number(id) : id, hash, albumId: identifier(row.AlbumID), _interval: seconds }, qualities([
    quality('128k', row.FileSize, row.FileHash), quality('320k', row.HQFileSize, row.HQFileHash),
    quality('flac', row.SQFileSize, row.SQFileHash), quality('flac24bit', row.ResFileSize, row.ResFileHash),
  ]));
}

function qq(row: JsonObject): CatalogTrack | undefined {
  const id = identifier(row.songmid ?? row.mid);
  const album = object(row.album);
  const file = object(row.file);
  const albumMid = identifier(row.albummid ?? album.mid);
  const songId = number(row.songid ?? row.id);
  return track('tx', id, {
    title: row.songname ?? row.title, artist: singers(row.singer), album: row.albumname ?? album.name,
    duration: duration(row.interval),
    artwork: albumMid ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumMid}.jpg` : undefined,
  }, {
    songmid: id, songId, albumId: albumMid, albumMid,
    strMediaMid: identifier(row.strMediaMid ?? row.media_mid ?? file.media_mid),
  }, qualities([
    quality('128k', row.size128 ?? file.size_128mp3), quality('320k', row.size320 ?? file.size_320mp3),
    quality('flac', row.sizeflac ?? file.size_flac), quality('flac24bit', file.size_hires),
  ]));
}

function netease(row: JsonObject): CatalogTrack | undefined {
  const id = identifier(row.id);
  const album = object(row.album ?? row.al);
  const picture = neteaseArtworkURL(album.picUrl) || artwork(album.picUrl);
  // The public search endpoint does not promise bitrate/privilege metadata.
  // Empty quality lists mean unknown, rather than claiming paid quality availability.
  return track('wy', id, {
    title: row.name, artist: singers(row.artists ?? row.ar), album: album.name,
    duration: duration(number(row.duration ?? row.dt) / 1000), artwork: picture,
  }, { songmid: Number.isSafeInteger(Number(id)) ? Number(id) : id, albumId: number(album.id) }, []);
}

function migu(row: JsonObject): CatalogTrack | undefined {
  const id = identifier(row.copyrightId);
  const album = object(list(row.albums)[0]);
  const image = object(list(row.imgItems)[0]);
  const songmid = identifier(row.songId);
  const formats: Record<string, Quality> = { PQ: '128k', HQ: '320k', SQ: 'flac', ZQ: 'flac24bit', ZQ24: 'flac24bit' };
  const types = qualities(list(row.newRateFormats).slice(0, 20).map(value => {
    const format = object(value);
    const type = formats[text(format.formatType)];
    return type ? quality(type, format.size ?? format.androidSize) : undefined;
  })).filter((entry, index, entries) => entries.findIndex(item => item.type === entry.type) === index);
  return track('mg', id, {
    title: row.name, artist: singers(row.singers), album: album.name,
    duration: duration(row.duration), artwork: image.img,
  }, {
    // This legacy public endpoint often omits songId. Never substitute its unrelated
    // catalogue `id`: scripts requiring songmid cannot use those results, while
    // scripts accepting copyrightId can. Unknown duration remains zero.
    ...(songmid ? { songmid } : {}), copyrightId: id, contentId: identifier(row.contentId),
    albumId: identifier(album.id),
    lrcUrl: artwork(row.lyricUrl) ?? null, mrcUrl: artwork(row.mrcurl) ?? null, trcUrl: artwork(row.trcUrl) ?? null,
  }, types);
}

function endpoint(platform: SourcePlatform, query: string, page: number): string {
  const q = encodeURIComponent(query);
  switch (platform) {
    // Match LX's public catalogue query. The reduced query hides catalogue
    // entries and promotes DJ/live alternatives even for an artist search.
    case 'kw': return `https://search.kuwo.cn/r.s?client=kt&all=${q}&pn=${page - 1}&rn=${CATALOG_PAGE_SIZE}&ver=kwplayer_ar_9.2.2.1&vipver=1&show_copyright_off=1&newver=1&ft=music&cluster=0&strategy=2012&encoding=utf8&rformat=json&vermerge=1&mobi=1&issubtitle=1`;
    case 'kg': return `https://songsearch.kugou.com/song_search_v2?keyword=${q}&page=${page}&pagesize=${CATALOG_PAGE_SIZE}&userid=0&clientver=&platform=WebFilter&filter=2&iscorrection=1&privilege_filter=0&area_code=1`;
    case 'tx': return `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&w=${q}&p=${page}&n=${CATALOG_PAGE_SIZE}`;
    case 'wy': return `https://music.163.com/api/search/get/web?s=${q}&type=1&offset=${(page - 1) * CATALOG_PAGE_SIZE}&limit=${CATALOG_PAGE_SIZE}`;
    case 'mg': return `https://app.c.nf.migu.cn/MIGUM2.0/v1.0/content/search_all.do?isCopyright=1&isCorrect=1&pageNo=${page}&pageSize=${CATALOG_PAGE_SIZE}&searchSwitch=%7B%22song%22%3A1%7D&text=${q}`;
  }
}

function parseResults(platform: SourcePlatform, payload: unknown, page: number): CatalogPage {
  const body = object(payload);
  const data = object(body.data);
  let rows: unknown;
  let count: unknown;
  let ok = false;
  switch (platform) {
    case 'kw': rows = body.abslist; count = body.TOTAL; ok = body.TOTAL !== undefined; break;
    case 'kg': rows = data.lists; count = data.total; ok = body.status === 1 && (!body.error_code || body.error_code === 0); break;
    case 'tx': rows = object(data.song).list; count = object(data.song).totalnum; ok = body.code === 0; break;
    case 'wy': rows = object(body.result).songs; count = object(body.result).songCount; ok = body.code === 200; break;
    case 'mg': rows = object(body.songResultData).result; count = object(body.songResultData).totalCount; ok = body.code === '000000'; break;
  }
  if (!ok) throw new CatalogSearchError(`${names[platform]}暂时无法提供搜索，请稍后重试或切换平台。`, 'unavailable', platform);
  if (!Array.isArray(rows)) {
    if (count === 0 || count === '0') return { tracks: [], page, total: 0, hasMore: false };
    throw new CatalogSearchError(`${names[platform]}返回的数据格式已变化，暂时无法读取歌曲。`, 'response', platform);
  }
  const tracks = parseCatalogRows(platform, rows.slice(0, MAX_RESULTS));
  if (rows.length && !tracks.length) throw new CatalogSearchError(`${names[platform]}的搜索结果缺少歌曲标识，暂时无法导入。`, 'response', platform);
  const total = (typeof count === 'number' || typeof count === 'string') && /^\d+$/.test(String(count)) && Number.isSafeInteger(Number(count)) ? Number(count) : null;
  // Pagination counts provider rows; Kugou groups may yield multiple recordings per row.
  return { tracks, page, total, hasMore: rows.length > 0 && (total === null ? rows.length >= CATALOG_PAGE_SIZE : page * CATALOG_PAGE_SIZE < total) };
}

/** Public provider rows, shared by search and playlist imports. Invalid entries are omitted. */
export function parseCatalogRows(platform: SourcePlatform, rows: unknown[]): CatalogTrack[] {
  const adapt = { kw: kuwo, kg: kugou, tx: qq, wy: netease, mg: migu }[platform];
  const result = new Map<string, CatalogTrack>();
  if (!adapt) return [];
  for (const value of rows) {
    const row = object(value);
    const candidates = platform === 'kg' ? [row, ...list(row.Grp).slice(0, 10).map(object)] : [row];
    for (const candidate of candidates) {
      const item = adapt(candidate);
      if (item && !result.has(item.id)) result.set(item.id, item);
    }
  }
  return [...result.values()];
}

/** Native fetch works directly; web may supply a same-origin development proxy. */
export async function searchCatalogPage(platform: SourcePlatform, query: string, options: SearchOptions = {}): Promise<CatalogPage> {
  if (!CATALOG_PLATFORMS.some(item => item.id === platform)) throw new CatalogSearchError('暂不支持这个音乐平台。', 'unavailable', platform);
  const keyword = query.trim();
  if (!keyword || keyword.length > 120) throw new CatalogSearchError('请输入 1–120 个字符的歌名或歌手。', 'invalid_query', platform);
  const page = options.page ?? 1;
  if (!Number.isSafeInteger(page) || page < 1 || page > 500) throw new CatalogSearchError('搜索页码需要在 1–500 之间。', 'invalid_query', platform);
  if (options.signal?.aborted) throw new CatalogSearchError('搜索已取消。', 'cancelled', platform);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  options.signal?.addEventListener('abort', cancel, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, TIMEOUT_MS);
  try {
    const response = await (options.fetchImpl ?? fetch)(endpoint(platform, keyword, page), {
      method: 'GET', headers: { Accept: 'application/json' }, credentials: 'omit', signal: controller.signal,
    });
    if (!response.ok) throw new CatalogSearchError(`${names[platform]}搜索暂不可用（HTTP ${response.status}），请稍后重试或切换平台。`, 'unavailable', platform);
    if (number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) throw new CatalogSearchError('搜索响应过大，请换一个更具体的关键词。', 'response', platform);
    const raw = await response.text();
    if (exceedsResponseLimit(raw)) throw new CatalogSearchError('搜索响应过大，请换一个更具体的关键词。', 'response', platform);
    let payload: unknown;
    try { payload = JSON.parse(raw); } catch { throw new CatalogSearchError(`${names[platform]}未返回有效的歌曲数据，请稍后重试。`, 'response', platform); }
    if (controller.signal.aborted) throw new Error('aborted');
    const result = parseResults(platform, payload, page);
    if (platform !== 'wy') return result;
    const missing = result.tracks.filter(track => !track.artwork).map(track => track.musicInfo.songmid);
    const covers = await fetchNeteaseCovers(missing, options.fetchImpl, controller.signal);
    if (controller.signal.aborted) throw new Error('aborted');
    if (!covers.size) return result;
    return { ...result, tracks: result.tracks.map(track => {
      const picture = !track.artwork && covers.get(String(track.musicInfo.songmid));
      return picture ? { ...track, artwork: picture, musicInfo: { ...track.musicInfo, img: picture } } : track;
    }) };
  } catch (error) {
    if (options.signal?.aborted) throw new CatalogSearchError('搜索已取消。', 'cancelled', platform);
    if (timedOut) throw new CatalogSearchError(`${names[platform]}搜索超时，请检查网络或切换平台。`, 'timeout', platform);
    if (error instanceof CatalogSearchError) throw error;
    throw new CatalogSearchError(`无法连接${names[platform]}。请检查网络；网页预览需通过开发代理访问音乐目录。`, 'network', platform);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', cancel);
  }
}

/** Backward compatible first-page helper used by source probes. */
export async function searchCatalog(platform: SourcePlatform, query: string, options: SearchOptions = {}): Promise<CatalogTrack[]> {
  return (await searchCatalogPage(platform, query, options)).tracks;
}
