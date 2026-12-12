import { useEffect, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { addSearchHistory, decodeSearchPreferences, DEFAULT_SEARCH, SearchPreferences, searchKey, SEARCH_PLATFORM_REVISION } from './search-state';
import { Track } from './model';
import { SourcePlatform } from './catalog-search';

export const SEARCH_STORAGE_KEY = 'yinxinle.search.v1';
type SearchStore = SearchPreferences & { hydrated: boolean; storageError: string };
export type SearchCache = { tracks: Track[]; platform: SourcePlatform; page: number; total: number | null; hasMore: boolean; stopReason: 'complete' | 'repeated' | 'limit' | null };
let snapshot: SearchStore = { ...DEFAULT_SEARCH, hydrated: false, storageError: '' };
let initialization: Promise<void> | undefined;
let writeChain = Promise.resolve();
let saveTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const touched = new Set<keyof SearchPreferences>();
const offsets = new Map<string, number>();
const caches = new Map<string, SearchCache>();
const emit = () => { for (const listener of listeners) listener(); };

function persist(immediate = false) {
  if (!snapshot.hydrated) return;
  if (saveTimer) clearTimeout(saveTimer);
  const write = () => {
    const { hydrated: _hydrated, storageError: _storageError, ...preferences } = snapshot;
    const raw = JSON.stringify({ ...preferences, platformRevision: SEARCH_PLATFORM_REVISION, offsets: Object.fromEntries([...offsets.entries()].slice(-20)) });
    writeChain = writeChain.then(() => AsyncStorage.setItem(SEARCH_STORAGE_KEY, raw)).then(() => {
      if (snapshot.storageError) { snapshot = { ...snapshot, storageError: '' }; emit(); }
    }).catch(() => { snapshot = { ...snapshot, storageError: '搜索记录暂未保存，请检查设备空间。' }; emit(); });
  };
  if (immediate) write();
  else saveTimer = setTimeout(write, 300);
}
function hydrateSearch() {
  initialization ??= AsyncStorage.getItem(SEARCH_STORAGE_KEY).then(raw => {
    const saved = decodeSearchPreferences(raw);
    for (const field of touched) Object.assign(saved, { [field]: snapshot[field] });
    if (raw && raw.length < 128 * 1024) {
      try {
        for (const [key, value] of Object.entries(JSON.parse(raw)?.offsets ?? {}).slice(-20)) {
          if (key.length < 160 && Number.isFinite(value) && (value as number) >= 0 && !offsets.has(key)) offsets.set(key, Math.min(value as number, 10_000_000));
        }
      } catch { /* Invalid preferences fall back to their validated defaults. */ }
    }
    snapshot = { ...saved, hydrated: true, storageError: '' }; emit();
    if (touched.size || raw) persist(true);
  }).catch(() => { snapshot = { ...snapshot, hydrated: true, storageError: '搜索历史暂时无法读取，可继续搜索。' }; emit(); });
  return initialization;
}
export function updateSearchPreferences(patch: Partial<SearchPreferences>) {
  for (const field of Object.keys(patch) as (keyof SearchPreferences)[]) touched.add(field);
  snapshot = { ...snapshot, ...patch }; emit(); persist(true);
}
export function rememberSearch(query: string, platform: SourcePlatform) {
  updateSearchPreferences({ history: addSearchHistory(snapshot.history, query, platform) });
}
export function forgetSearch(query?: string, platform?: SourcePlatform) {
  updateSearchPreferences({ history: query && platform ? snapshot.history.filter(item => searchKey(item.platform, item.query) !== searchKey(platform, query)) : [] });
}
export function getSearchCache(key: string) { return caches.get(key); }
export function setSearchCache(key: string, cache: SearchCache) {
  caches.delete(key); caches.set(key, cache);
  if (caches.size > 5) caches.delete(caches.keys().next().value!);
}
export function getSearchOffset(key: string) { return offsets.get(key) ?? 0; }
export function setSearchOffset(key: string, value: number) { if (Number.isFinite(value)) { offsets.set(key, Math.max(0, value)); persist(); } }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const getSnapshot = () => snapshot;
export function useSearchPreferences() {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  useEffect(() => { void hydrateSearch(); }, []);
  return state;
}
