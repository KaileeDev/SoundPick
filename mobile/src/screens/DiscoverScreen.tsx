import React, { useCallback, useDeferredValue, useRef } from 'react';
import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { OnlineSearch, SearchHistory } from '../components/OnlineSearch';
import { SourceShortcut } from '../components/SourceManager';
import { useSources } from '../state/SourcesContext';
import { useTheme } from '../state/ThemeContext';
import { Cover, Empty, Label } from '../components/ui';
import { ScreenHeader } from '../components/ScreenHeader';
import { TrackRow } from '../components/TrackRow';
import { useLibrary } from '../state/LibraryContext';
import { HomeLibrary } from '../components/HomeLibrary';
import { getSearchOffset, setSearchOffset, updateSearchPreferences, useSearchPreferences } from '../lib/search-store';

export function DiscoverScreen() {
  const { width } = useWindowDimensions(), { tracks, playlists } = useLibrary(), { colors, ui } = useTheme();
  const source = useSources(), params = useLocalSearchParams<{ online?: string }>(), preferences = useSearchPreferences();
  const mode = preferences.mode || (source.active || params.online === '1' ? 'online' : 'library');
  const query = preferences.query, setQuery = (value: string) => updateSearchPreferences({ query: value });
  const scroll = useRef<React.ElementRef<typeof ScrollView>>(null), offsetKey = `discover:${mode}:${query.trim()}`;
  useFocusEffect(useCallback(() => { const frame = requestAnimationFrame(() => scroll.current?.scrollTo({ y: getSearchOffset(offsetKey), animated: false })); return () => cancelAnimationFrame(frame); }, [offsetKey]));
  const search = useDeferredValue(query.trim().toLowerCase()), compact = width < 768;
  const filtered = tracks.filter(t => `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(search)), foundLists = playlists.filter(p => p.name.toLowerCase().includes(search));
  const header = <>{!search && params.online !== '1' && <SourceShortcut />}{(search || params.online === '1') && <View style={[ui.row, { gap: 10, marginBottom: 8, flexWrap: 'wrap' }]}>{([{ id: 'online', title: '在线音乐' }, { id: 'library', title: '我的音乐库' }] as const).map(tab => <Pressable key={tab.id} accessibilityRole="button" accessibilityState={{ selected: mode === tab.id }} onPress={() => updateSearchPreferences({ mode: tab.id })} style={({ pressed }) => [{ minHeight: 48, justifyContent: 'center', paddingVertical: 8, paddingHorizontal: 18, borderRadius: 24, backgroundColor: mode === tab.id ? colors.blueLight : colors.canvas, opacity: pressed ? .6 : 1 }]}><Label style={{ color: mode === tab.id ? colors.blue : colors.muted, fontSize: 13, fontWeight: '600' }}>{tab.title}</Label></Pressable>)}</View>}</>;
  return <View style={{ flex: 1, backgroundColor: colors.bg }}><View style={{ paddingHorizontal: compact ? 22 : 38, paddingTop: compact ? 18 : 30, width: '100%', maxWidth: 1440, alignSelf: 'center' }}><ScreenHeader query={query} onSearch={setQuery} /></View>
    {(search || params.online === '1') && mode === 'online' ? <OnlineSearch query={query} onQueryChange={setQuery} header={header} /> : <ScrollView ref={scroll} testID="discover-content" onScroll={event => setSearchOffset(offsetKey, event.nativeEvent.contentOffset.y)} scrollEventThrottle={100} keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: compact ? 22 : 38, paddingBottom: 32, width: '100%', maxWidth: 1440, alignSelf: 'center' }}>
      {header}{!search && <SearchHistory onSelect={entry => updateSearchPreferences({ query: entry.query, platform: entry.platform, manualPlatform: true, mode: 'online' })} />}
      {search ? <View style={{ gap: 18 }}><Label style={ui.title}>搜索结果</Label><Label style={ui.muted}>在你的音乐库中找到 {filtered.length} 首音乐、{foundLists.length} 份歌单</Label>{foundLists.map(p => <Pressable key={p.id} onPress={() => router.navigate({ pathname: '/library', params: { playlistId: p.id, collectionId: '' } })} style={[ui.row, { gap: 14, paddingVertical: 6 }]}><Cover name={p.cover} size={56} /><View style={ui.flex}><Label style={{ fontWeight: '600' }}>{p.name}</Label><Label style={ui.muted}>歌单 · {p.trackIds.length} 首</Label></View><ChevronRight size={18} color={colors.muted} /></Pressable>)}{filtered.map((t, i) => <TrackRow key={t.id} track={t} tracks={filtered} index={i} />)}{!filtered.length && !foundLists.length && <Empty title="还没找到这段旋律" subtitle="试试其他关键词，或到音乐库导入更多音乐。" />}</View> : <HomeLibrary />}
    </ScrollView>}
  </View>;
}
