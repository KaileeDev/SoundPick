import React, { useDeferredValue, useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, TextInput, View } from 'react-native';
import { isMac, usePageDimensions } from '../lib/desktop';
import { Search, X } from 'lucide-react-native';
import { router } from 'expo-router';
import { OnlineSearch, SearchHistory } from '../components/OnlineSearch';
import { MusicChip, MusicPageTitle, MusicText, musicColors as c, musicPagePadding, MUSIC_PAGE_WIDTH, RoundCover } from '../components/MusicUI';
import { libraryTerms, matchesLibraryText, searchLibraryTracks } from '../lib/library-browse';
import { TrackRow } from '../components/TrackRow';
import { useLibrary } from '../state/LibraryContext';
import { updateSearchPreferences, useSearchPreferences } from '../lib/search-store';

const fieldBackground = isMac ? '#26272C' : '#FFFFFF';
const fieldInk = isMac ? c.text : '#111111';

export function SearchScreen() {
  const { width, height } = usePageDimensions(), padding = musicPagePadding(width), preferences = useSearchPreferences(), lib = useLibrary(), shortLandscape = height < 500 && width > height;
  const [focused, setFocused] = useState(false), query = preferences.query, search = useDeferredValue(query.trim().toLocaleLowerCase());
  const mode = preferences.mode || 'online';
  const localQuery = mode === 'library' ? search : '';
  const tracks = useMemo(() => localQuery ? searchLibraryTracks(lib.tracks, localQuery) : [], [lib.tracks, localQuery]);
  const playlists = useMemo(() => {
    const terms = libraryTerms(localQuery);
    return terms.length ? lib.playlists.filter(p => matchesLibraryText(p.name, terms)) : [];
  }, [lib.playlists, localQuery]);
  const results = useMemo(() => [...playlists, ...tracks], [playlists, tracks]);
  return <View style={{ flex: 1, backgroundColor: c.bg }}>
    <View style={{ paddingHorizontal: padding, paddingTop: isMac ? 14 : shortLandscape ? 0 : width < 768 ? 2 : 20, paddingBottom: shortLandscape ? 8 : 18, width: '100%', maxWidth: MUSIC_PAGE_WIDTH, alignSelf: 'center' }}>{(!shortLandscape || isMac) && <MusicPageTitle title="搜索" />}
      <View testID="music-search-field" style={{ flexDirection: 'row', alignItems: 'center', gap: 9, backgroundColor: fieldBackground, borderRadius: isMac ? 12 : 6, minHeight: 48, paddingLeft: 12, paddingRight: 4, marginTop: shortLandscape ? 4 : 14, borderWidth: isMac ? 1 : 2, borderColor: focused ? c.green : fieldBackground }}><Search size={isMac ? 19 : 24} color={fieldInk} strokeWidth={2} /><TextInput accessibilityLabel="搜索音乐" placeholder="想听什么？" placeholderTextColor={isMac ? c.muted : '#303030'} value={query} maxLength={120} onChangeText={value => updateSearchPreferences({ query: value })} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} returnKeyType="search" autoCorrect={false} style={{ flex: 1, minWidth: 0, minHeight: 44, fontSize: 16, color: fieldInk, paddingVertical: 8 }} />{!!query && <Pressable accessibilityRole="button" accessibilityLabel="清空搜索" onPress={() => updateSearchPreferences({ query: '' })} style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}><X size={20} color={fieldInk} /></Pressable>}</View>
      {!!search && <View style={{ flexDirection: 'row', gap: 8, marginTop: 16 }}>{(['online', 'library'] as const).map(tab => <MusicChip key={tab} selected={mode === tab} onPress={() => updateSearchPreferences({ mode: tab })}>{tab === 'online' ? '在线音乐' : '音乐库'}</MusicChip>)}</View>}
    </View>
    {!search ? <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: padding, paddingBottom: isMac ? 28 : 156, width: '100%', maxWidth: MUSIC_PAGE_WIDTH, alignSelf: 'center' }}><SearchHistory onSelect={entry => updateSearchPreferences({ query: entry.query, platform: entry.platform, manualPlatform: true, mode: 'online' })} /></ScrollView> : mode === 'online' ? <OnlineSearch query={query} onQueryChange={value => updateSearchPreferences({ query: value })} /> : <FlatList testID="local-search-results" key={localQuery}
      data={results} keyExtractor={item => ('trackIds' in item ? 'playlist:' : 'track:') + item.id} initialNumToRender={10} maxToRenderPerBatch={10} windowSize={5}
      keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: padding, paddingBottom: isMac ? 28 : 156, width: '100%', maxWidth: MUSIC_PAGE_WIDTH, alignSelf: 'center' }}
      ListHeaderComponent={<MusicText accessibilityRole="header" style={{ fontSize: 20, fontWeight: '700', paddingBottom: 8 }}>搜索结果</MusicText>}
      ListEmptyComponent={<MusicText style={{ color: c.muted }}>音乐库中没有匹配的歌曲或歌单。</MusicText>}
      renderItem={({ item, index }) => 'trackIds' in item
        ? <Pressable testID="local-playlist-result" accessibilityRole="button" onPress={() => router.navigate({ pathname: '/library', params: { playlistId: item.id, albumId: '', filter: '', collectionId: '' } })}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 }}>
          <RoundCover cover={item.cover} size={48} />
          <View style={{ flex: 1, minWidth: 0 }}><MusicText numberOfLines={1}>{item.name}</MusicText><MusicText style={{ color: c.muted, fontSize: 13 }}>歌单 · {item.trackIds.length} 首</MusicText></View>
        </Pressable>
        : <TrackRow track={item} tracks={tracks} index={index - playlists.length} />} />}
  </View>;
}
