import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { isMac, usePageDimensions } from '../lib/desktop';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { ArrowDownUp, Check, Disc3, FolderOpen, Heart, LayoutGrid, Link, List, LucideIcon, Music2, Pencil, Pin, Plus, Search, Trash2, Upload, UserPlus, Users, X } from 'lucide-react-native';
import { useLibrary } from '../state/LibraryContext';
import { FollowedArtist, useMusicProfile } from '../state/MusicProfileContext';
import { useTheme } from '../state/ThemeContext';
import { useActions } from '../components/LibraryActions';
import { Cover, Sheet } from '../components/ui';
import { MusicChip, musicColors, MusicIcon, musicPagePadding, MusicPageTitle, MusicText, MusicTheme } from '../components/MusicUI';
import { ArtistPortrait } from '../components/MusicArtwork';
import { Playlist, SyncRecord, Track } from '../lib/model';
import { libraryTerms, matchesLibraryText, searchLibraryTracks } from '../lib/library-browse';
import { TrackRow } from '../components/TrackRow';
import { artistKey, artistNames } from '../lib/music-profile';
import { validPlaylistState } from '../lib/playlist-sync';

const PREFERENCES_KEY = 'soundpick.library-view.v1';
type Preferences = { layout: 'list' | 'grid'; filter: 'all' | 'playlists' | 'artists'; sort: 'recent' | 'name' | 'added' };
const DEFAULT_PREFERENCES: Preferences = { layout: 'list', filter: 'all', sort: 'recent' };
const SORT_NAMES: Record<Preferences['sort'], string> = { recent: '最近播放', name: '名称', added: '添加时间' };
type Item = { id: string; name: string; subtitle: string; addedAt: number; recent: number } & (
  { kind: 'likes' } | { kind: 'playlist'; playlist: Playlist } | { kind: 'artist'; artist: FollowedArtist } | { kind: 'add-artist' }
);

function decodePreferences(raw: string | null): Preferences {
  if (!raw) return DEFAULT_PREFERENCES;
  const value = JSON.parse(raw);
  if (!value || typeof value !== 'object') return DEFAULT_PREFERENCES;
  return {
    layout: value.layout === 'grid' ? 'grid' : 'list',
    filter: value.filter === 'playlists' || value.filter === 'artists' ? value.filter : 'all',
    sort: value.sort === 'name' || value.sort === 'added' ? value.sort : 'recent',
  };
}

function playlistAddedAt(record?: SyncRecord): number {
  if (!record) return 0;
  // Legacy playlists have no createdAt. Keep their earliest surviving field stamp.
  return validPlaylistState(record.data.sync, record.updatedAt)
    ? Math.min(record.updatedAt, ...Object.values(record.data.sync.fields).map(field => field.at))
    : record.updatedAt;
}

function MenuRow({ icon: Icon, title, onPress, selected, disabled }: { icon: LucideIcon; title: string; onPress: () => void; selected?: boolean; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.menuRow, { opacity: disabled ? .4 : pressed ? .6 : 1 }]}>
    <Icon size={23} color={musicColors.text} strokeWidth={1.7} />
    <MusicText style={{ fontSize: 16, flex: 1 }}>{title}</MusicText>
    {selected && <Check size={21} color={musicColors.green} />}
  </Pressable>;
}

function ItemArtwork({ item, size }: { item: Item; size: number }) {
  if (item.kind === 'likes') return <LinearGradient colors={['#4D20EB', '#8F9EE0', '#C1E6D5']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Heart size={size * .38} color="#FFFFFF" fill="#FFFFFF" strokeWidth={0} /></LinearGradient>;
  if (item.kind === 'artist') return <ArtistPortrait name={item.name} image={item.artist.image} size={size} />;
  if (item.kind === 'playlist') return <Cover name={item.playlist.cover} size={size} style={{ borderRadius: 0 }} />;
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: musicColors.card, alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Plus size={size * .43} color={musicColors.muted} strokeWidth={1.2} /></View>;
}

export function LibraryHubScreen() {
  const lib = useLibrary(), actions = useActions(), music = useMusicProfile();
  const { width, height } = usePageDimensions(), { effectiveFontScale } = useTheme();
  const [preferences, setPreferences] = useState<Preferences>(DEFAULT_PREFERENCES);
  const livePreferences = useRef(preferences), touched = useRef(false), writes = useRef(Promise.resolve());
  const [searching, setSearching] = useState(false), [query, setQuery] = useState('');
  const [onlySongs, setOnlySongs] = useState(false);
  const [panel, setPanel] = useState<'add' | 'sort' | 'artists' | null>(null);
  const [selectedArtist, setSelectedArtist] = useState<FollowedArtist | null>(null);
  const [contentWidth, setContentWidth] = useState(width);
  const search = useDeferredValue(query.trim()), padding = musicPagePadding(width);
  const setNotice = lib.setNotice;

  useEffect(() => {
    let alive = true;
    void AsyncStorage.getItem(PREFERENCES_KEY).then(raw => {
      if (!alive || touched.current) return;
      try { const saved = decodePreferences(raw); livePreferences.current = saved; setPreferences(saved); }
      catch { setNotice('音乐库显示偏好无法读取，已使用默认排列。'); }
    }, () => { if (alive) setNotice('音乐库显示偏好暂时无法读取。'); });
    return () => { alive = false; };
  }, [setNotice]);

  const changePreferences = useCallback((patch: Partial<Preferences>) => {
    touched.current = true;
    const next = { ...livePreferences.current, ...patch };
    livePreferences.current = next; setPreferences(next);
    writes.current = writes.current.then(() => AsyncStorage.setItem(PREFERENCES_KEY, JSON.stringify(next))).catch(() => setNotice('音乐库显示偏好尚未保存，请检查设备空间。'));
  }, [setNotice]);

  const catalogue = useMemo<Item[]>(() => {
    const tracks = new Map(lib.tracks.map(track => [track.id, track]));
    const history = new Map(lib.library.history.map((id, index) => [id, index]));
    const artistHistory = new Map<string, number>();
    lib.library.history.forEach((id, index) => {
      const track = tracks.get(id);
      if (track) artistNames(track.artist).forEach(name => { const key = artistKey(name); if (!artistHistory.has(key)) artistHistory.set(key, index); });
    });
    const playlistRecords = new Map(lib.library.records.filter(record => record.kind === 'playlist' && !record.deleted).map(record => [String(record.data.id), record]));
    const rows: Item[] = [];
    if (preferences.filter !== 'artists') {
      lib.playlists.forEach(playlist => {
        let count = 0, recent = Infinity;
        for (const id of playlist.trackIds) {
          if (!tracks.has(id)) continue;
          count++;
          recent = Math.min(recent, history.get(id) ?? Infinity);
        }
        rows.push({ id: `playlist:${playlist.id}`, kind: 'playlist', playlist, name: playlist.name, subtitle: `歌单 · ${count} 首歌曲`, addedAt: playlistAddedAt(playlistRecords.get(playlist.id)), recent });
      });
    }
    if (preferences.filter !== 'playlists') {
      music.profile.artists.forEach(artist => rows.push({ id: `artist:${artist.id}`, kind: 'artist', artist, name: artist.name, subtitle: '艺人', addedAt: artist.addedAt, recent: artistHistory.get(artistKey(artist.name)) ?? Infinity }));
    }
    const collator = typeof Intl !== 'undefined' && Intl.Collator ? new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' }) : null;
    rows.sort((a, b) => {
      if (preferences.sort === 'recent' && a.recent !== b.recent) return a.recent < b.recent ? -1 : 1;
      if (preferences.sort !== 'name' && a.addedAt !== b.addedAt) return b.addedAt - a.addedAt;
      return collator ? collator.compare(a.name, b.name) : a.name.localeCompare(b.name);
    });
    if (preferences.filter !== 'artists') {
      let count = 0;
      for (const id of lib.favorites) if (tracks.has(id)) count++;
      rows.unshift({ id: 'liked-songs', kind: 'likes', name: '已点赞的歌曲', subtitle: `歌单 · ${count} 首歌曲`, addedAt: 0, recent: -1 });
    }
    if (preferences.filter !== 'playlists') rows.push({ id: 'add-artist', kind: 'add-artist', name: '添加艺人', subtitle: '', addedAt: 0, recent: Infinity });
    return rows;
  }, [lib.tracks, lib.playlists, lib.favorites, lib.library.records, lib.library.history, music.profile.artists, preferences.filter, preferences.sort]);

  const mixed = !!search && preferences.filter === 'all';
  const matches = useMemo(() => mixed ? searchLibraryTracks(lib.tracks, search) : [], [lib.tracks, mixed, search]);
  const items = useMemo<(Item | Track)[]>(() => {
    if (!search) return catalogue;
    if (mixed && onlySongs) return matches;
    const terms = libraryTerms(search);
    const found = catalogue.filter(item => item.kind !== 'add-artist' && matchesLibraryText(
      item.kind === 'likes' ? '已点赞的歌曲 喜欢 收藏 歌单' : `${item.name} ${item.subtitle}`, terms
    ));
    return [...found, ...matches];
  }, [catalogue, matches, mixed, onlySongs, search]);

  const compactHeight = height < 500 || height / effectiveFontScale < 420;
  const grid = !mixed && !(compactHeight && searching) && preferences.layout === 'grid', gap = 16;
  const list = useRef<FlatList<Item | Track>>(null);
  useEffect(() => {
    if (!compactHeight) list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [compactHeight, preferences.filter, preferences.sort, onlySongs, search]);
  const available = Math.max(0, Math.min(contentWidth, 1200) - padding * 2);
  const columns = grid ? Math.max(1, Math.min(6, Math.floor((available + gap) / (150 * Math.min(effectiveFontScale, 1.7) + gap)))) : 1;
  const cardWidth = Math.max(64, (available - (columns - 1) * gap) / columns);
  const run = (action: () => void) => { setPanel(null); setSelectedArtist(null); try { action(); } catch (error) { setNotice(error instanceof Error ? error.message : '操作未完成，请重试。'); } };
  const openItem = (item: Item) => {
    if (item.kind === 'likes') router.navigate('/favorites');
    else if (item.kind === 'playlist') router.navigate({ pathname: '/library', params: { playlistId: item.playlist.id, collectionId: '', albumId: '', filter: 'tracks' } });
    else if (item.kind === 'artist') router.navigate({ pathname: '/artist', params: { id: item.artist.id, radio: '' } });
    else music.addArtist();
  };
  const openManagement = (filter: 'tracks' | 'albums') => router.navigate({ pathname: '/library', params: { playlistId: '', collectionId: '', albumId: '', filter } });

  const header = <>
    <View style={[styles.header, { paddingHorizontal: compactHeight ? 0 : padding, paddingTop: compactHeight || width < 768 ? 2 : 20 }]}>
      <MusicPageTitle title="音乐库"><MusicIcon icon={searching ? X : Search} label={searching ? '关闭音乐库搜索' : '搜索音乐库'} onPress={() => { if (searching) { setQuery(''); setOnlySongs(false); } setSearching(!searching); }} /><MusicIcon icon={Plus} label="添加到音乐库" onPress={() => setPanel('add')} size={30} /></MusicPageTitle>
      {searching && <View style={styles.searchField}><Search size={20} color={musicColors.muted} /><TextInput autoFocus accessibilityLabel="搜索音乐库内容" value={query} onChangeText={value => { setQuery(value); if (!value.trim()) setOnlySongs(false); }} placeholder={preferences.filter === 'artists' ? '搜索艺人' : preferences.filter === 'playlists' ? '搜索歌单' : '歌曲、专辑、歌单或艺人'} placeholderTextColor={musicColors.muted} selectionColor={musicColors.text} returnKeyType="search" autoCorrect={false} style={styles.input} />{!!query && <MusicIcon icon={X} size={18} label="清空音乐库搜索" onPress={() => { setQuery(''); setOnlySongs(false); }} />}</View>}
      <View style={styles.filters}>
        <MusicChip selected={preferences.filter === 'playlists'} onPress={() => { setOnlySongs(false); changePreferences({ filter: preferences.filter === 'playlists' ? 'all' : 'playlists' }); }}>歌单</MusicChip>
        <MusicChip selected={preferences.filter === 'artists'} onPress={() => { setOnlySongs(false); changePreferences({ filter: preferences.filter === 'artists' ? 'all' : 'artists' }); }}>艺人</MusicChip>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, marginLeft: 'auto' }}>
          <Pressable accessibilityRole="button" accessibilityLabel="查看全部歌曲" hitSlop={6} onPress={() => openManagement('tracks')} style={({ pressed }) => [styles.shortcut, { opacity: pressed ? .6 : 1 }]}>
            <Music2 size={16} color={musicColors.text} /><MusicText style={{ fontSize: 14, lineHeight: 20 }}>歌曲</MusicText>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="查看全部专辑" hitSlop={6} onPress={() => openManagement('albums')} style={({ pressed }) => [styles.shortcut, { opacity: pressed ? .6 : 1 }]}>
            <Disc3 size={16} color={musicColors.text} /><MusicText style={{ fontSize: 14, lineHeight: 20 }}>专辑</MusicText>
          </Pressable>
        </View>
      </View>
    </View>
    <View style={[styles.toolbar, !compactHeight && { paddingLeft: padding, paddingRight: Math.max(4, padding - 12) }]}>
      {mixed ? <>
        <MusicText accessibilityLiveRegion="polite" style={{ color: musicColors.muted, fontSize: 13 }}>{matches.length} 首歌曲</MusicText>
        <Pressable accessibilityRole="button" accessibilityState={{ selected: onlySongs }} onPress={() => setOnlySongs(!onlySongs)} style={[styles.sortButton, { paddingHorizontal: 12 }]}>
          {onlySongs && <Check size={16} color={musicColors.green} />}<MusicText style={{ fontSize: 13, color: onlySongs ? musicColors.green : musicColors.text }}>仅看歌曲</MusicText>
        </Pressable>
      </> : <>
      <Pressable accessibilityRole="button" accessibilityLabel={`音乐库排序，当前${SORT_NAMES[preferences.sort]}`} onPress={() => setPanel('sort')} style={({ pressed }) => [styles.sortButton, { opacity: pressed ? .6 : 1 }]}><ArrowDownUp size={18} color={musicColors.text} strokeWidth={1.8} /><MusicText style={{ fontSize: 13 }}>{SORT_NAMES[preferences.sort]}</MusicText></Pressable>
      {!(compactHeight && searching) && <MusicIcon icon={grid ? List : LayoutGrid} size={20} label={grid ? '切换为列表视图' : '切换为网格视图'} onPress={() => changePreferences({ layout: grid ? 'list' : 'grid' })} />}
      </>}
    </View>
  </>;
  return <MusicTheme><View testID="library-hub" onLayout={event => setContentWidth(event.nativeEvent.layout.width)} style={styles.page}>
    {!compactHeight && header}
    <FlatList ref={list} key={`${preferences.layout}:${columns}`} ListHeaderComponent={compactHeight ? header : undefined} data={items} numColumns={columns} keyExtractor={item => 'kind' in item ? item.id : 'track:' + item.id} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: padding, paddingBottom: isMac ? 28 : 156, maxWidth: 1200, width: '100%', alignSelf: 'center' }} columnWrapperStyle={columns > 1 ? { gap } : undefined} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" initialNumToRender={12} maxToRenderPerBatch={12} windowSize={7}
      renderItem={({ item, index }) => !('kind' in item) ?
        <TrackRow track={item} tracks={matches} index={index - (items.length - matches.length)} /> :
        <Pressable accessibilityRole="button" accessibilityLabel={item.kind === 'likes' ? `${item.name}，${item.subtitle}` : item.kind === 'add-artist' ? '添加艺人' : `打开${item.kind === 'artist' ? '艺人' : '歌单'} ${item.name}`} accessibilityHint={item.kind === 'artist' ? '长按可编辑或移除艺人' : undefined} accessibilityActions={item.kind === 'artist' ? [{ name: 'longpress', label: '管理艺人' }] : undefined} accessibilityState={{ disabled: item.kind === 'add-artist' && !music.ready }} disabled={item.kind === 'add-artist' && !music.ready} onAccessibilityAction={() => { if (item.kind === 'artist') setSelectedArtist(item.artist); }} onPress={() => openItem(item)} onLongPress={item.kind === 'artist' ? () => setSelectedArtist(item.artist) : undefined} style={({ pressed }) => [grid ? { width: cardWidth, marginBottom: 24, gap: 9 } : styles.listItem, { opacity: pressed ? .6 : 1 }]}>
        <ItemArtwork item={item} size={grid ? cardWidth : 64} />
        <View style={{ flex: grid ? undefined : 1, minWidth: 0, gap: grid ? 2 : 1 }}><MusicText numberOfLines={grid || effectiveFontScale > 1.35 ? 2 : 1} style={{ fontSize: grid ? 15 : 17, lineHeight: grid ? 22 : 25, fontWeight: grid ? '600' : '400' }}>{item.name}</MusicText>{!!item.subtitle && <View style={styles.subtitle}>{item.kind === 'likes' && <Pin size={13} color={musicColors.green} fill={musicColors.green} strokeWidth={1.5} />}<MusicText numberOfLines={grid || effectiveFontScale > 1.35 ? 2 : 1} style={{ color: musicColors.muted, fontSize: 14, lineHeight: 22 }}>{item.subtitle}</MusicText></View>}</View>
      </Pressable>}
      ListEmptyComponent={<View style={{ paddingVertical: 52, gap: 10, alignItems: 'center' }}><MusicText style={{ fontSize: 20, fontWeight: '600', textAlign: 'center' }}>没有找到匹配内容</MusicText><MusicText style={{ color: musicColors.muted, textAlign: 'center' }}>{mixed ? '试试其他歌名、歌手或专辑。' : '试试其他歌单或艺人名字。'}</MusicText></View>}
    />
    <Sheet visible={panel === 'sort'} title="排序方式" onClose={() => setPanel(null)}>{(['recent', 'name', 'added'] as const).map(sort => <MenuRow key={sort} icon={sort === 'name' ? List : ArrowDownUp} title={SORT_NAMES[sort]} selected={preferences.sort === sort} onPress={() => { changePreferences({ sort }); setPanel(null); }} />)}</Sheet>
    <Sheet visible={panel === 'add'} title="添加到音乐库" onClose={() => setPanel(null)}>
      <MenuRow icon={Plus} title="新建歌单" onPress={() => run(actions.create)} />
      <MenuRow icon={Upload} title="导入歌单" disabled={actions.busy} onPress={() => run(actions.importPlaylist)} />
      <MenuRow icon={Music2} title="导入本地音乐" disabled={actions.busy} onPress={() => run(actions.importMusic)} />
      <MenuRow icon={Link} title="添加音乐链接" onPress={() => run(actions.addURL)} />
      <MenuRow icon={UserPlus} title="添加艺人" disabled={!music.ready} onPress={() => run(music.addArtist)} />
      {!!music.profile.artists.length && <MenuRow icon={Users} title="管理艺人" onPress={() => setPanel('artists')} />}
      <View style={{ height: 1, backgroundColor: musicColors.card }} />
      <MenuRow icon={FolderOpen} title="管理全部音乐" onPress={() => run(() => openManagement('tracks'))} />
      <MenuRow icon={Disc3} title="浏览专辑" onPress={() => run(() => openManagement('albums'))} />
    </Sheet>
    <Sheet visible={panel === 'artists'} title="管理艺人" onClose={() => setPanel(null)}>{music.profile.artists.map(artist => <Pressable key={artist.id} accessibilityRole="button" accessibilityLabel={`管理艺人 ${artist.name}`} onPress={() => { setPanel(null); setSelectedArtist(artist); }} style={({ pressed }) => [styles.menuRow, { opacity: pressed ? .6 : 1 }]}><ArtistPortrait name={artist.name} image={artist.image} size={44} /><MusicText style={{ fontSize: 16, flex: 1 }}>{artist.name}</MusicText><Pencil size={20} color={musicColors.muted} /></Pressable>)}</Sheet>
    <Sheet visible={!!selectedArtist} title={selectedArtist?.name || '艺人'} onClose={() => setSelectedArtist(null)}><MenuRow icon={Pencil} title="编辑艺人资料" onPress={() => { if (selectedArtist) run(() => music.editArtist(selectedArtist)); }} /><MenuRow icon={Trash2} title="移出音乐库" onPress={() => { if (selectedArtist) run(() => { music.removeArtist(selectedArtist.id); setNotice('已从音乐库移除艺人'); }); }} /></Sheet>
  </View></MusicTheme>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: musicColors.bg },
  header: { paddingTop: 2, paddingBottom: 8, width: '100%', maxWidth: 1200, alignSelf: 'center' },
  filters: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 10, flexWrap: 'wrap' },
  shortcut: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 },
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, width: '100%', maxWidth: 1200, alignSelf: 'center' },
  sortButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 },
  listItem: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 80, paddingVertical: 8 },
  subtitle: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingRight: 2 },
  searchField: { flexDirection: 'row', alignItems: 'center', paddingLeft: 12, backgroundColor: musicColors.card, borderRadius: 6, marginTop: 4, marginBottom: 8 },
  input: { color: musicColors.text, fontSize: 16, minHeight: 48, flex: 1, minWidth: 0, paddingHorizontal: 10, paddingVertical: 10 },
  menuRow: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 6 },
});
