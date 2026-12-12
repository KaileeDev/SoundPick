import { utf8Bytes } from './model';
import publicPicks from '../data/public-playlist-picks.json';

// Public metadata contracts checked against LX Music's wy/songList adapter:
// https://github.com/lyswhut/lx-music-mobile/blob/master/src/utils/musicSdk/wy/songList.js
// The public API below needs no account, Cookie, encryption, or audio resolver.
export const ONLINE_PLAYLIST_CATEGORIES = ['全部', '华语', '粤语经典', '欧美', '轻音乐', '放松', '流行'] as const;
export const ONLINE_PLAYLIST_PAGE_SIZE = 20;
export type OnlinePlaylistCategory = typeof ONLINE_PLAYLIST_CATEGORIES[number];
export type OnlinePlaylistOrder = 'recommend' | 'hot' | 'new';
export type OnlinePlaylist = {
  id: string;
  platform: 'wy';
  name: string;
  cover: string;
  description: string;
  creator: string;
  trackCount: number;
  playCount: number;
  /** Pass directly to fetchPlaylistImport; fetching a feed never fetches tracks. */
  url: string;
};
export type OnlinePlaylistPage = {
  playlists: OnlinePlaylist[];
  page: number;
  pageSize: number;
  total: number | null;
  hasMore: boolean;
  order: OnlinePlaylistOrder;
  category: OnlinePlaylistCategory;
};
export type OnlinePlaylistQuery = {
  order?: OnlinePlaylistOrder;
  category?: OnlinePlaylistCategory;
  page?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
};

type ErrorCode = 'invalid_request' | 'network' | 'timeout' | 'response' | 'unavailable' | 'cancelled';
export class OnlinePlaylistError extends Error {
  constructor(message: string, readonly code: ErrorCode) {
    super(message);
    this.name = code === 'cancelled' ? 'AbortError' : 'OnlinePlaylistError';
  }
}
type ObjectValue = Record<string, unknown>;
const LIMIT = 2 * 1024 * 1024, TIMEOUT = 15_000;
const object = (value: unknown): ObjectValue => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as ObjectValue : {};
function text(value: unknown, max = 512): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const entities: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
  return String(value).replace(/<br\s*\/?\s*>/gi, ' ').replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (match, entity: string) => {
      const name = entity.toLowerCase();
      if (!name.startsWith('#')) return entities[name] ?? match;
      const point = name.startsWith('#x') ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : '';
    }).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}
function count(value: unknown): number | undefined {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) return;
  const result = Number(value);
  return Number.isSafeInteger(result) && result >= 0 ? result : undefined;
}
function coverURL(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048) return '';
  const raw = text(value, 2048).replace(/^http:/i, 'https:');
  try { const url = new URL(raw); return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''; }
  catch { return ''; }
}
function playlist(value: unknown): OnlinePlaylist | undefined {
  const row = object(value);
  if (typeof row.id === 'number' && !Number.isSafeInteger(row.id)) return;
  const id = text(row.id, 21), name = text(row.name);
  if (!/^[1-9]\d{0,19}$/.test(id) || !name) return;
  return {
    id, platform: 'wy', name, cover: coverURL(row.coverImgUrl ?? row.picUrl),
    description: text(row.description ?? row.copywriter, 4096), creator: text(object(row.creator).nickname),
    trackCount: count(row.trackCount) ?? 0, playCount: count(row.playCount) ?? 0,
    url: `https://music.163.com/playlist?id=${id}`,
  };
}

// Each pick was checked against the provider's public playlist detail endpoint.
export function publicPlaylistPicks(category: OnlinePlaylistCategory): OnlinePlaylist[] {
  return publicPicks[category].flatMap(([id, name, coverImgUrl, trackCount]) => {
    const item = playlist({ id, name, coverImgUrl, trackCount });
    return item ? [item] : [];
  });
}

/**
 * Each category is requested independently rather than relabeling a shared list.
 * Cantonese classics is a topic, not an upstream tag: unknown tags silently
 * return unrelated playlists, so this topic uses the public playlist search.
 * `new` means newly listed playlists, never newly released songs. Upstream may
 * legitimately return no public results for it; no other feed is substituted.
 * Anonymous recommendations are a single batch; only hot/new lists paginate.
 */
export async function fetchOnlinePlaylists(query: OnlinePlaylistQuery = {}): Promise<OnlinePlaylistPage> {
  const order = query.order ?? 'hot', category = query.category ?? '全部', page = query.page ?? 1;
  if (!['recommend', 'hot', 'new'].includes(order) || !ONLINE_PLAYLIST_CATEGORIES.includes(category) || !Number.isSafeInteger(page) || page < 1 || page > 500) throw new OnlinePlaylistError('歌单分类、排序或页码无效。', 'invalid_request');
  if (order === 'recommend' && category !== '全部') throw new OnlinePlaylistError('公开推荐暂不支持分类筛选，请选择热门分类歌单。', 'invalid_request');
  if (category === '粤语经典' && order === 'new') throw new OnlinePlaylistError('粤语经典暂不支持按最新排序，请选择热门歌单。', 'invalid_request');
  if (query.signal?.aborted) throw new OnlinePlaylistError('歌单加载已取消。', 'cancelled');
  const base = { page, pageSize: ONLINE_PLAYLIST_PAGE_SIZE, order, category };
  // Do not refetch and repeat the same unpaginated recommendation batch.
  if (order === 'recommend' && page > 1) return { ...base, playlists: [], total: null, hasMore: false };
  const offset = (page - 1) * ONLINE_PLAYLIST_PAGE_SIZE;
  const topicSearch = category === '粤语经典';
  const endpoint = order === 'recommend'
    ? `https://music.163.com/api/personalized/playlist?limit=${ONLINE_PLAYLIST_PAGE_SIZE}&total=true`
    : topicSearch
    ? `https://music.163.com/api/search/get?s=${encodeURIComponent(category)}&type=1000&limit=${ONLINE_PLAYLIST_PAGE_SIZE}&offset=${offset}`
    : `https://music.163.com/api/playlist/list?cat=${encodeURIComponent(category)}&order=${order}&limit=${ONLINE_PLAYLIST_PAGE_SIZE}&offset=${offset}&total=true`;
  const controller = new AbortController();
  const abort = () => controller.abort();
  query.signal?.addEventListener('abort', abort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, TIMEOUT);
  try {
    const response = await (query.fetchImpl ?? fetch)(endpoint, { method: 'GET', headers: { Accept: 'application/json' }, credentials: 'omit', redirect: 'error', signal: controller.signal });
    if (!response.ok) throw new OnlinePlaylistError(`公开歌单暂不可用（HTTP ${response.status}），请稍后重试。`, 'unavailable');
    if (Number(response.headers.get('content-length')) > LIMIT) throw new OnlinePlaylistError('平台返回的歌单单页内容过大。', 'response');
    const raw = await response.text();
    if (controller.signal.aborted) throw new Error('aborted');
    if (utf8Bytes(raw) > LIMIT) throw new OnlinePlaylistError('平台返回的歌单单页内容过大。', 'response');
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { throw new OnlinePlaylistError('平台返回了无法识别的歌单数据。', 'response'); }
    const body = object(parsed);
    if (body.code !== 200) throw new OnlinePlaylistError('平台暂未开放这些公开歌单，请稍后重试。', 'unavailable');
    if (order !== 'recommend' && !topicSearch && body.cat !== undefined && body.cat !== category) throw new OnlinePlaylistError('平台返回了不同的歌单分类，请稍后重试。', 'response');
    const result = topicSearch ? object(body.result) : body;
    const rows = order === 'recommend' ? body.result : result.playlists;
    if (!Array.isArray(rows)) throw new OnlinePlaylistError('平台歌单列表的格式已变化，请稍后重试。', 'response');
    const unique = new Map<string, OnlinePlaylist>();
    for (const row of rows.slice(0, ONLINE_PLAYLIST_PAGE_SIZE)) {
      const item = playlist(row); if (item && !unique.has(item.id)) unique.set(item.id, item);
    }
    if (rows.length && !unique.size) throw new OnlinePlaylistError('平台歌单缺少有效的名称或标识，暂时无法读取。', 'response');
    const consumed = Math.min(rows.length, ONLINE_PLAYLIST_PAGE_SIZE);
    const total = order === 'recommend' ? consumed : count(topicSearch ? result.playlistCount : body.total) ?? null;
    const more = topicSearch ? result.hasMore : body.more;
    const hasMore = order !== 'recommend' && consumed > 0 && more !== false && (total !== null ? offset + consumed < total : more === true || consumed >= ONLINE_PLAYLIST_PAGE_SIZE);
    return { ...base, playlists: [...unique.values()], total, hasMore };
  } catch (error) {
    if (query.signal?.aborted) throw new OnlinePlaylistError('歌单加载已取消。', 'cancelled');
    if (timedOut) throw new OnlinePlaylistError('公开歌单加载超时，请检查网络后重试。', 'timeout');
    if (error instanceof OnlinePlaylistError) throw error;
    throw new OnlinePlaylistError('暂时无法连接公开歌单服务，请检查网络后重试。', 'network');
  } finally {
    clearTimeout(timer); query.signal?.removeEventListener('abort', abort);
  }
}
