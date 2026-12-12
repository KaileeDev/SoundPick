import { AUTOMATIC_PLATFORM_PRIORITY, CatalogPage, SourcePlatform, toLibraryTrack } from './catalog-search';
import { Track } from './model';

export type SearchSort = 'relevance' | 'title' | 'artist' | 'duration';
export type SearchHistoryEntry = { query: string; platform: SourcePlatform; at: number };
export type SearchPreferences = { query: string; mode: 'online' | 'library' | null; platform: SourcePlatform; manualPlatform: boolean; sort: SearchSort; history: SearchHistoryEntry[] };
export const DEFAULT_SEARCH: SearchPreferences = { query: '', mode: null, platform: AUTOMATIC_PLATFORM_PRIORITY[0], manualPlatform: false, sort: 'relevance', history: [] };
export const SEARCH_PLATFORM_REVISION = 3;
export function selectSearchPlatform(preferred: SourcePlatform, supported: readonly SourcePlatform[]): SourcePlatform | undefined {
  return supported.includes(preferred) ? preferred : AUTOMATIC_PLATFORM_PRIORITY.find(platform => supported.includes(platform));
}
export const MAX_SEARCH_TRACKS = 1000;
export const SEARCH_HISTORY_LIMIT = 20;
export const isSearchPlatform = (value: unknown): value is SourcePlatform => ['kw', 'kg', 'tx', 'wy', 'mg'].includes(value as string);
export const isSearchSort = (value: unknown): value is SearchSort => ['relevance', 'title', 'artist', 'duration'].includes(value as string);
export const searchKey = (platform: SourcePlatform, query: string) => `${platform}:${query.trim().toLocaleLowerCase()}`;

export function decodeSearchPreferences(raw: string | null): SearchPreferences {
  if (!raw || raw.length > 128 * 1024) return { ...DEFAULT_SEARCH };
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_SEARCH };
    const history: SearchHistoryEntry[] = [];
    for (const entry of Array.isArray(value.history) ? value.history : []) {
      if (!entry || typeof entry.query !== 'string' || !entry.query.trim() || entry.query.trim().length > 120 || !isSearchPlatform(entry.platform) || !Number.isSafeInteger(entry.at) || entry.at < 0) continue;
      const next = { query: entry.query.trim(), platform: entry.platform, at: entry.at };
      if (!history.some(item => searchKey(item.platform, item.query) === searchKey(next.platform, next.query))) history.push(next);
      if (history.length >= SEARCH_HISTORY_LIMIT) break;
    }
    const manualPlatform = isSearchPlatform(value.platform) && (value.platformRevision === SEARCH_PLATFORM_REVISION
      ? value.manualPlatform === true
      : value.platform !== 'kg' && (value.platform !== 'kw' || value.platformRevision === 2));
    return {
      query: typeof value.query === 'string' && value.query.length <= 120 ? value.query : '',
      mode: value.mode === 'online' || value.mode === 'library' ? value.mode : null,
      platform: manualPlatform ? value.platform : DEFAULT_SEARCH.platform,
      manualPlatform,
      sort: isSearchSort(value.sort) ? value.sort : 'relevance', history,
    };
  } catch { return { ...DEFAULT_SEARCH }; }
}

export function addSearchHistory(history: SearchHistoryEntry[], query: string, platform: SourcePlatform, at = Date.now()): SearchHistoryEntry[] {
  const keyword = query.trim();
  if (!keyword || keyword.length > 120) return history;
  const key = searchKey(platform, keyword);
  return [{ query: keyword, platform, at }, ...history.filter(item => searchKey(item.platform, item.query) !== key)].slice(0, SEARCH_HISTORY_LIMIT);
}

export function appendSearchPage(previous: Track[], page: CatalogPage, manualPlatform = false): { tracks: Track[]; hasMore: boolean; stopReason: 'complete' | 'repeated' | 'limit' | null } {
  const ids = new Set(previous.map(track => track.id));
  const additions = page.tracks.filter(track => { if (ids.has(track.id)) return false; ids.add(track.id); return true; });
  const tracks = [...previous, ...additions.map(item => {
    const track = toLibraryTrack(item);
    if (manualPlatform) track.platformSelection = 'manual';
    return track;
  })].slice(0, MAX_SEARCH_TRACKS);
  const stopReason = !page.hasMore ? 'complete' : previous.length && page.tracks.length && !additions.length ? 'repeated' : tracks.length >= MAX_SEARCH_TRACKS || page.page >= 500 ? 'limit' : null;
  return { tracks, hasMore: stopReason === null, stopReason };
}

/** Only explicit title markers are labelled; a plain title does not establish an original recording. */
export function recordingVersions(title: string): string[] {
  const labels: string[] = [];
  if (/(?:[（(【\[]\s*纯音乐(?:版)?\s*[）)】\]]|[\s·-]+纯音乐(?:版)?$)/.test(title.trim())) labels.push('纯音乐');
  if (/(?:\blive\b|现场|演唱会)/i.test(title)) labels.push('现场');
  if (/(?:\bcover\b|翻唱)/i.test(title)) labels.push('翻唱');
  if (/(?:伴奏|\binstrumental\b|\bkaraoke\b)/i.test(title)) labels.push('伴奏');
  if (/(?:\bremix\b|混音)/i.test(title)) labels.push('混音');
  if (/\bdj\b/i.test(title)) labels.push('DJ');
  if (/(?:试听|片段|铃声|\bpreview\b)/i.test(title)) labels.push('试听/片段');
  if (/(?:原唱|原版)/.test(title)) labels.push('原版标注');
  return labels.length ? labels : ['版本未标注'];
}

export function sortSearchTracks(tracks: Track[], sort: SearchSort): Track[] {
  if (sort === 'relevance') return tracks;
  const compare = (a: string, b: string) => a.localeCompare(b, 'zh-CN', { numeric: true });
  return tracks.map((track, index) => ({ track, index })).sort((a, b) => {
    const order = sort === 'duration' ? (a.track.duration || Number.MAX_SAFE_INTEGER) - (b.track.duration || Number.MAX_SAFE_INTEGER) : compare(a.track[sort], b.track[sort]);
    return order || a.index - b.index;
  }).map(item => item.track);
}
