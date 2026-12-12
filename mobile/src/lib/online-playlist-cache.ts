import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchOnlinePlaylists, OnlinePlaylist, OnlinePlaylistPage, ONLINE_PLAYLIST_CATEGORIES, publicPlaylistPicks } from './online-playlists';
import { fetchPlaylistImport, PlaylistImport } from './playlist-import';
import { sourceFetch } from './source-http';
import { isMac } from './desktop';

export type FeedQuery = { order: 'recommend' | 'hot' | 'new'; category: typeof ONLINE_PLAYLIST_CATEGORIES[number] };
const feeds = new Map<string, { data: OnlinePlaylistPage; at: number }>();
const cards = new Map<string, OnlinePlaylist>();
const details = new Map<string, { data: PlaylistImport; at: number }>();
const TTL = 5 * 60_000;
const feedKey = (query: FeedQuery, page = 1) => `${query.order}:${query.category}:${page}`;
export const playlistCardKey = (platform: string, id: string) => `${platform}:${id}`;
export function rememberPlaylistCard(item: OnlinePlaylist) {
  const key = playlistCardKey(item.platform, item.id);
  cards.delete(key); cards.set(key, item);
  while (cards.size > 240) cards.delete(cards.keys().next().value!);
}
export const getPlaylistCard = (platform: string, id: string) => cards.get(playlistCardKey(platform, id));

let active = 0;
type Job = { start: () => void; signal: AbortSignal; cancel: () => void };
const queue: Job[] = [];
const abortError = () => new Error('已取消加载');
function drain() {
  while (active < 2 && queue.length) {
    const job = queue.shift()!;
    job.signal.removeEventListener('abort', job.cancel);
    if (job.signal.aborted) { job.cancel(); continue; }
    active++; job.start();
  }
}
/** Catalogue jobs never resolve audio URLs, and at most two run at once. */
function limited<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(abortError()); return; }
    const job: Job = { signal, cancel: () => { const index = queue.indexOf(job); if (index >= 0) queue.splice(index, 1); reject(abortError()); }, start: () => { void work().then(resolve, reject).finally(() => { active--; drain(); }); } };
    queue.push(job); signal.addEventListener('abort', job.cancel, { once: true }); drain();
  });
}
async function loadFeed(query: FeedQuery, page: number, signal: AbortSignal, refresh = false) {
  const key = feedKey(query, page), cached = feeds.get(key);
  if (!refresh && cached && Date.now() - cached.at < TTL) return cached.data;
  const data = await limited(signal, () => fetchOnlinePlaylists({ ...query, page, signal, fetchImpl: sourceFetch }));
  if (signal.aborted) throw abortError();
  feeds.delete(key); feeds.set(key, { data, at: Date.now() });
  while (feeds.size > 24) feeds.delete(feeds.keys().next().value!);
  data.playlists.forEach(rememberPlaylistCard);
  return data;
}
export function getPlaylistDetail(platform: string, id: string) {
  const value = details.get(playlistCardKey(platform, id));
  return value && Date.now() - value.at < TTL ? value.data : undefined;
}
export async function loadPlaylistDetail(platform: string, id: string, signal: AbortSignal, refresh = false) {
  if (platform !== 'wy' || !/^\d{1,20}$/.test(id)) throw new Error('这份在线歌单的地址无效。');
  const cached = getPlaylistDetail(platform, id);
  if (cached && !refresh) return cached;
  // A detail page is loaded only after it is opened; the homepage fetches covers alone.
  const data = await fetchPlaylistImport(`https://music.163.com/playlist?id=${id}`, { signal, fetchImpl: sourceFetch });
  if (signal.aborted) throw abortError();
  const key = playlistCardKey(platform, id);
  details.delete(key); details.set(key, { data, at: Date.now() });
  while (details.size > 3) details.delete(details.keys().next().value!);
  return data;
}

type FeedState = { key: string; playlists: OnlinePlaylist[]; page: number; hasMore: boolean; loading: boolean; error: string; showingPicks: boolean };
const initial = (query: FeedQuery): FeedState => {
  const cached = feeds.get(feedKey(query));
  const picks = isMac && !cached && query.order !== 'new' ? publicPlaylistPicks(query.category) : [];
  return { key: feedKey(query), playlists: cached?.data.playlists || picks, page: cached ? 1 : 0, hasMore: cached?.data.hasMore ?? false, loading: !cached, error: '', showingPicks: picks.length > 0 };
};
export function useOnlineFeed(query: FeedQuery, enabled = true) {
  const key = feedKey(query), { order, category } = query;
  const [state, setState] = useState(() => initial(query));
  const latest = useRef(state), request = useRef<AbortController | null>(null), failedPage = useRef(1), busy = useRef(false);
  latest.current = state;
  const run = useCallback(async (page: number, refresh = false) => {
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    busy.current = true;
    failedPage.current = page;
    setState(before => ({ ...(before.key === key ? before : initial({ order, category })), loading: true, error: '' }));
    try {
      const result = await loadFeed({ order, category }, page, controller.signal, refresh);
      if (controller.signal.aborted) return;
      setState(before => {
        const previous = page > 1 && before.key === key ? before.playlists : [];
        const playlists = [...new Map([...previous, ...result.playlists].map(item => [playlistCardKey(item.platform, item.id), item])).values()];
        return { key, playlists, page, hasMore: result.hasMore && (page === 1 || playlists.length > previous.length), loading: false, error: '', showingPicks: false };
      });
    } catch (error) {
      if (!controller.signal.aborted) setState(before => ({ ...before, loading: false, error: error instanceof Error ? error.message : '歌单暂时未能加载，请重试。' }));
    } finally { if (request.current === controller) busy.current = false; }
  }, [key, order, category]);
  useEffect(() => { if (enabled) void run(1); return () => request.current?.abort(); }, [enabled, run]);
  return { ...(state.key === key ? state : initial(query)), refresh: () => void run(1, true), retry: () => void run(failedPage.current, true), loadMore: () => { const now = latest.current; if (now.key === key && !busy.current && !now.loading && !now.error && now.hasMore) void run(now.page + 1); } };
}
