import { useTheme } from '../state/ThemeContext';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, Pressable, ScrollView, View } from 'react-native';
import { isMac, usePageDimensions } from '../lib/desktop';
import { router, useFocusEffect } from 'expo-router';
import { X } from 'lucide-react-native';
import { AUTOMATIC_PLATFORM_PRIORITY, CATALOG_PLATFORMS, searchCatalogPage } from '../lib/catalog-search';
import { searchAvailableCatalog } from '../lib/catalog-fallback';
import { sourceFetch } from '../lib/source-http';
import { Track } from '../lib/model';
import { appendSearchPage, recordingVersions, SearchHistoryEntry, searchKey, SearchSort, selectSearchPlatform, sortSearchTracks } from '../lib/search-state';
import { forgetSearch, getSearchCache, getSearchOffset, rememberSearch, SearchCache, setSearchCache, setSearchOffset, updateSearchPreferences, useSearchPreferences } from '../lib/search-store';
import { useSources } from '../state/SourcesContext';
import { Button, IconButton, Label } from './ui';
import { TrackRow } from './TrackRow';
import { MUSIC_PAGE_WIDTH, musicPagePadding } from './MusicUI';

export function SearchHistory({ onSelect }: { onSelect: (entry: SearchHistoryEntry) => void }) {
  const { colors, ui } = useTheme();
  const { history } = useSearchPreferences();
  if (!history.length) return null;
  return <View style={{ gap: 8, marginBottom: 18 }}>
    <View style={[ui.row, { justifyContent: 'space-between', gap: 12 }]}><Label accessibilityRole="header" style={{ color: colors.ink, fontSize: 16, fontWeight: '600' }}>最近搜索</Label><Button variant="ghost" onPress={() => forgetSearch()}>清空搜索历史</Button></View>
    <View style={{ gap: 4 }}>{history.map(entry => <View key={searchKey(entry.platform, entry.query)} style={[ui.row, { borderRadius: 12, backgroundColor: colors.canvas }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`搜索历史 ${entry.query} · ${CATALOG_PLATFORMS.find(p => p.id === entry.platform)?.name}`} onPress={() => onSelect(entry)} style={({ pressed }) => [ui.flex, ui.row, { minHeight: 48, gap: 12, paddingHorizontal: 14, opacity: pressed ? .6 : 1 }]}><Label numberOfLines={1} style={{ flex: 1, fontSize: 14 }}>{entry.query}</Label><Label style={{ fontSize: 12, color: colors.muted }}>{CATALOG_PLATFORMS.find(p => p.id === entry.platform)?.name}</Label></Pressable>
      <IconButton icon={X} label={`删除搜索历史 ${entry.query} · ${entry.platform}`} size={16} onPress={() => forgetSearch(entry.query, entry.platform)} />
    </View>)}</View>
  </View>;
}

const SORTS: { id: SearchSort; name: string }[] = [{ id: 'relevance', name: '综合' }, { id: 'title', name: '歌名' }, { id: 'artist', name: '歌手' }, { id: 'duration', name: '时长' }];
type RequestState = { key: string; page: number; loading: boolean; error: string };

/** The results own the vertical list so loading more never nests a long list inside a ScrollView. */
export function OnlineSearch({ query, onQueryChange, header }: { query: string; onQueryChange?: (query: string) => void; header?: React.ReactElement }) {
  const { colors, ui } = useTheme();
  const source = useSources(), preferences = useSearchPreferences(), { width } = usePageDimensions();
  const platforms = CATALOG_PLATFORMS.filter(p => source.definitions[p.id]);
  const supported = platforms.map(p => p.id);
  const platform = selectSearchPlatform(preferences.platform, supported);
  const explicit = preferences.manualPlatform && platform === preferences.platform;
  const searchId = searchKey(platform ?? preferences.platform, query);
  const key = explicit ? searchId : `auto:${supported.join(',')}:${searchId}`;
  const offsetKey = `${key}:${preferences.sort}`;
  const [loaded, setLoaded] = useState<{ key: string; cache: SearchCache } | null>(null);
  const [request, setRequest] = useState<RequestState | null>(null);
  const cache = loaded?.key === key ? loaded.cache : getSearchCache(key);
  const currentRequest = request?.key === key ? request : null;
  const controller = useRef<AbortController | null>(null), mounted = useRef(true);
  const list = useRef<FlatList<Track>>(null), restoredOffsetKey = useRef(''), activeOffsetKey = useRef(offsetKey), focused = useRef(false);
  const canSearch = preferences.hydrated && source.status === 'ready' && !!platform && !!query.trim();
  const hasCache = !!cache;
  const sorted = sortSearchTracks(cache?.tracks ?? [], preferences.sort);
  const run = async (page: number, previous?: SearchCache) => {
    if (!platform || source.status !== 'ready') return;
    controller.current?.abort();
    const active = new AbortController(); controller.current = active;
    const live = () => mounted.current && controller.current === active && !active.signal.aborted;
    setRequest({ key, page, loading: true, error: '' });
    try {
      const requested = previous?.platform ?? (explicit ? platform : undefined);
      const options = { page, signal: active.signal, fetchImpl: sourceFetch };
      const result = requested
        ? { ...await searchCatalogPage(requested, query, options), platform: requested }
        : await searchAvailableCatalog(query, supported, options);
      if (!live()) return;
      if (page === 1) rememberSearch(query, result.platform);
      const merged = appendSearchPage(previous?.tracks ?? [], result, explicit);
      const next = { ...merged, page, platform: result.platform, total: result.total };
      setSearchCache(key, next); setLoaded({ key, cache: next });
      setRequest({ key, page, loading: false, error: '' });
    } catch (error) {
      if (live()) {
        if (page === 1) rememberSearch(query, platform);
        setRequest({ key, page, loading: false, error: error instanceof Error ? error.message : '歌曲搜索失败，请重试。' });
      }
    }
  };
  const runRef = useRef(run);
  useLayoutEffect(() => { runRef.current = run; activeOffsetKey.current = offsetKey; });
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; controller.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!canSearch || getSearchCache(key)) return () => controller.current?.abort();
    const timer = setTimeout(() => { void runRef.current(1); }, 450);
    return () => { clearTimeout(timer); controller.current?.abort(); };
  }, [canSearch, key]);
  const restoreOffset = useCallback(() => {
    if (!focused.current || (canSearch && !hasCache)) return;
    list.current?.scrollToOffset({ offset: getSearchOffset(offsetKey), animated: false });
    restoredOffsetKey.current = offsetKey;
  }, [canSearch, hasCache, offsetKey]);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    const frame = requestAnimationFrame(restoreOffset);
    // Hidden tab scenes can emit a synthetic scroll-to-zero while their size collapses.
    // Stop accepting those events before the scene is hidden, preserving the last visible offset.
    return () => {
      focused.current = false;
      cancelAnimationFrame(frame);
      if (Platform.OS === 'web' && restoredOffsetKey.current === offsetKey && activeOffsetKey.current === offsetKey) {
        const node = list.current?.getNativeScrollRef() as unknown as { scrollTop?: number } | null;
        if (typeof node?.scrollTop === 'number') setSearchOffset(offsetKey, node.scrollTop);
      }
      restoredOffsetKey.current = '';
    };
  }, [restoreOffset, offsetKey]));
  const chooseHistory = (entry: SearchHistoryEntry) => { updateSearchPreferences({ platform: entry.platform, manualPlatform: true, mode: 'online' }); onQueryChange?.(entry.query); };
  const busy = canSearch && (!!currentRequest?.loading || (!cache && !currentRequest?.error));
  const error = canSearch ? currentRequest?.error : '';
  const shownPlatform = cache?.platform ?? platform;
  const platformName = CATALOG_PLATFORMS.find(p => p.id === shownPlatform)?.name;
  const spacing = { paddingHorizontal: musicPagePadding(width), paddingTop: 0, paddingBottom: isMac ? 28 : 156, width: '100%' as const, maxWidth: MUSIC_PAGE_WIDTH, alignSelf: 'center' as const };
  const choosePlatform = (selected: typeof preferences.platform) => {
    if (explicit && selected === platform) return;
    if (Platform.OS === 'web') {
      const node = list.current?.getNativeScrollRef() as unknown as { scrollTop?: number } | null;
      if (typeof node?.scrollTop === 'number') setSearchOffset(offsetKey, node.scrollTop);
    }
    restoredOffsetKey.current = '';
    updateSearchPreferences({ platform: selected, manualPlatform: true });
  };
  const platformSelector = source.status === 'ready' && platforms.length > 0 && <ScrollView horizontal style={{ flexGrow: 0 }} showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: musicPagePadding(width), paddingBottom: 14, gap: 8 }}>{platforms.map(p => <Pressable key={p.id} accessibilityRole="radio" accessibilityLabel={`搜索平台：${p.name}`} aria-checked={shownPlatform === p.id} accessibilityState={{ checked: shownPlatform === p.id }} onPress={() => choosePlatform(p.id)} style={({ pressed }) => [{ minHeight: 48, paddingHorizontal: 17, borderRadius: 24, justifyContent: 'center', backgroundColor: shownPlatform === p.id ? colors.blueLight : colors.canvas, opacity: pressed ? .6 : 1 }]}><Label style={{ color: shownPlatform === p.id ? colors.blue : colors.muted, fontSize: 13 }}>{p.name}</Label></Pressable>)}{preferences.manualPlatform && <Button variant="ghost" onPress={() => updateSearchPreferences({ platform: AUTOMATIC_PLATFORM_PRIORITY[0], manualPlatform: false })}>恢复自动选择</Button>}</ScrollView>;
  const listHeader = <View style={{ gap: 14, marginBottom: 14 }}>
    {!!preferences.storageError && <Label accessibilityRole="alert" style={{ color: colors.red, fontSize: 13 }}>{preferences.storageError}</Label>}
    {source.status !== 'ready' ? <View style={{ backgroundColor: colors.canvas, padding: 24, borderRadius: 16, gap: 12 }}><Label style={{ fontSize: 17, color: colors.ink, fontWeight: '600' }}>先连接你的音乐源</Label><Label style={ui.muted}>{source.status === 'loading' ? '音源正在初始化，请稍候。' : source.status === 'error' ? '音源未就绪，请到设置查看原因并重试。' : '导入洛雪 .js 音源后，即可搜索歌曲、收藏和添加歌单。'}</Label><Button variant="secondary" onPress={() => router.navigate('/settings')} style={{ alignSelf: 'flex-start' }}>管理音源</Button></View> : !platform ? <Label style={ui.muted}>当前没有自动选用的平台，请手动选择平台或切换音源。</Label> : <>
      {!query.trim() ? <><SearchHistory onSelect={chooseHistory} /><Label style={[ui.muted, { paddingVertical: 16 }]}>在上方输入歌名或歌手，发现下一首喜欢的歌。</Label></> : <>
        <View style={[ui.row, { flexWrap: 'wrap', gap: 4 }]}><Label style={{ fontSize: 12, color: colors.muted, marginRight: 8 }}>排序</Label>{SORTS.map(sort => <Pressable key={sort.id} accessibilityRole="radio" accessibilityLabel={`搜索排序：${sort.name}`} aria-checked={preferences.sort === sort.id} accessibilityState={{ checked: preferences.sort === sort.id }} onPress={() => updateSearchPreferences({ sort: sort.id })} style={({ pressed }) => [{ minHeight: 48, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 24, backgroundColor: preferences.sort === sort.id ? colors.blueLight : 'transparent', opacity: pressed ? .6 : 1 }]}><Label style={{ color: preferences.sort === sort.id ? colors.blue : colors.muted, fontSize: 13 }}>{sort.name}</Label></Pressable>)}</View>
        {preferences.sort !== 'relevance' && <Label style={{ fontSize: 12, color: colors.muted }}>按已加载的结果排序，加载更多后一起排序。</Label>}
        {!!cache && <Label style={ui.muted}>{cache.tracks.length ? `已加载 ${cache.tracks.length} 首${cache.total !== null ? ` · 平台报告 ${cache.total} 条` : ''} · ${source.active?.name}` : '没有找到相关音乐，试试其他关键词或平台。'}</Label>}
        {!!cache?.tracks.length && <Label style={{ fontSize: 12, color: colors.muted }}>版本标签来自标题；音源返回的音频与原唱仍需核对。</Label>}
      </>}
    </>}
  </View>;
  const footer = <View style={{ gap: 12, paddingTop: 18, paddingBottom: 12 }}>
    {busy && <View accessibilityLiveRegion="polite" style={[ui.row, { gap: 10, paddingVertical: 18 }]}><ActivityIndicator color={colors.blue} /><Label style={ui.muted}>{cache ? '正在加载更多…' : '正在搜索…'}</Label></View>}
    {!!error && <><Label accessibilityRole="alert" style={{ color: colors.red, fontSize: 13, lineHeight: 22 }}>{error}</Label><Button variant="secondary" onPress={() => void run(currentRequest?.page ?? 1, cache)} style={{ alignSelf: 'flex-start' }}>{cache ? '重试加载更多' : '重试搜索'}</Button></>}
    {canSearch && !!cache?.tracks.length && !busy && !error && (cache.hasMore ? <Button variant="secondary" onPress={() => void run(cache.page + 1, cache)} style={{ alignSelf: 'center' }}>加载更多</Button> : <Label style={[ui.muted, { textAlign: 'center' }]}>{cache.stopReason === 'repeated' ? '平台返回了重复结果，已停止加载。可切换关键词或平台。' : cache.stopReason === 'limit' ? '已加载 1000 首，请用更具体的关键词继续查找。' : '已显示全部可读取的结果'}</Label>)}
  </View>;
  return <View style={{ flex: 1, backgroundColor: colors.bg }}><View style={{ paddingHorizontal: musicPagePadding(width) }}>{header}</View>{platformSelector}<FlatList ref={list} testID="online-search-results" data={source.status === 'ready' && query.trim() ? sorted : []} keyExtractor={track => track.id} style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={spacing} keyboardShouldPersistTaps="handled" initialNumToRender={16} maxToRenderPerBatch={12} windowSize={7} ListHeaderComponent={listHeader} ListFooterComponent={footer}
    renderItem={({ item, index }) => <View testID={`search-result-${item.id}`} style={{ paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: colors.line }}><TrackRow track={item} index={index} tracks={sorted} /><View style={[ui.row, { gap: 8, flexWrap: 'wrap', paddingLeft: width >= 768 ? 98 : 62, paddingRight: 12 }]}>{[platformName, ...recordingVersions(item.title)].map(label => <View key={label} style={{ backgroundColor: colors.canvas, borderRadius: 5, paddingHorizontal: 7, paddingVertical: 3 }}><Label style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{label}</Label></View>)}{!!item.album && <Label numberOfLines={1} style={{ fontSize: 12, color: colors.muted, flexShrink: 1 }}>{item.album}</Label>}</View></View>}
    onContentSizeChange={() => { if (restoredOffsetKey.current !== offsetKey) restoreOffset(); }} scrollEventThrottle={16} onScroll={event => { if (restoredOffsetKey.current === offsetKey) setSearchOffset(offsetKey, event.nativeEvent.contentOffset.y); }} /></View>;
}
