import { useTheme } from '../state/ThemeContext';
import React, { useDeferredValue, useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, View } from 'react-native';
import { usePageDimensions } from '../lib/desktop';
import { ArrowLeft, ArrowUpDown, ArrowUpRight, CheckSquare, Download, Edit3, FolderOpen, Heart, Link, LucideIcon, ListChecks, Play, Plus, Trash2, Upload, Search, X } from 'lucide-react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { collections } from '../data/catalog';
import { Button, Cover, Empty, Field, Label, Sheet } from '../components/ui';
import { LibraryHeader } from '../components/LibraryHeader';
import { LibraryFilters, useTrackFilters } from '../components/LibraryFilters';
import { libraryTerms, matchesLibraryText, tracksInOrder } from '../lib/library-browse';
import { TrackRow } from '../components/TrackRow';
import { ManagedTrackRow, ReorderTrackRow } from '../components/ManagedTrackRow';
import { Playlist, Track } from '../lib/model';
import { useLibrary } from '../state/LibraryContext';
import { usePlayer } from '../state/PlayerContext';
import { useActions } from '../components/LibraryActions';
import { useOffline } from '../state/OfflineContext';
import { libraryAlbums } from '../lib/albums';
import { AlbumBrowser } from '../components/AlbumBrowser';
import { LibraryHubScreen } from './LibraryHubScreen';
import { MusicIcon, musicPagePadding } from '../components/MusicUI';

type AlbumBookmark = { id: string; query: string };

export function LibraryScreen() {
  const [bookmark, setBookmark] = useState<AlbumBookmark>();
  const params = useLocalSearchParams<{ playlistId?: string; collectionId?: string; albumId?: string; filter?: string }>();
  if (!params.playlistId && !params.collectionId && !params.albumId && !params.filter) return <LibraryHubScreen />;
  return <LibraryContent key={`${params.playlistId || ''}:${params.collectionId || ''}:${params.albumId || ''}:${params.filter || ''}`} {...params} bookmark={bookmark} setBookmark={setBookmark} />;
}

function Tool({ label, icon: Icon, onPress, disabled, loading }: {
  label: string; icon: LucideIcon; onPress: () => void; disabled?: boolean; loading?: boolean;
}) {
  const { width } = usePageDimensions(), { ui, colors, effectiveFontScale } = useTheme();
  if (width / effectiveFontScale >= 740 || loading)
    return <Button icon={Icon} variant="ghost" disabled={disabled} loading={loading} style={{ paddingHorizontal: 12 }} onPress={onPress}>{label}</Button>;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} aria-disabled={disabled} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [ui.row, { justifyContent: 'center', minWidth: 44, minHeight: 48, opacity: disabled ? .35 : pressed ? .55 : 1 }]}>
    <Icon color={colors.ink} size={20} strokeWidth={1.7} />
  </Pressable>;
}

function LibraryContent({ playlistId, collectionId, albumId, filter, bookmark, setBookmark }: {
  playlistId?: string; collectionId?: string; albumId?: string; filter?: string;
  bookmark?: AlbumBookmark; setBookmark: (value?: AlbumBookmark) => void;
}) {
  const { colors, ui, largeText } = useTheme();
  const { width, height } = usePageDimensions(), lib = useLibrary(), player = usePlayer(), actions = useActions(), offline = useOffline();
  const atAlbumShelf = filter === 'albums' && !albumId && !playlistId && !collectionId;
  const [query, setQuery] = useState(atAlbumShelf ? bookmark?.query ?? '' : ''), [managing, setManaging] = useState(false), [sorting, setSorting] = useState(false), [dragging, setDragging] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set()), [positionTrack, setPositionTrack] = useState<Track | null>(null), [position, setPosition] = useState(''), [error, setError] = useState('');
  const search = useDeferredValue(query.trim());
  const pending = query.trim() !== search;
  const tab = filter === 'playlists' || filter === 'recent' || filter === 'albums' ? filter : 'tracks';
  const compact = width < 768 || largeText;
  const browsingAlbums = !playlistId && !collectionId && tab === 'albums';
  const albums = useMemo(() => browsingAlbums ? libraryAlbums(lib.tracks) : [], [lib.tracks, browsingAlbums]);
  const album = albumId ? albums.find(item => item.id === albumId) : undefined;
  const own = useMemo(() => playlistId ? lib.playlists.find(item => item.id === playlistId) : undefined, [playlistId, lib.playlists]);
  const p = own || collections.find(item => item.id === collectionId) || album;
  const missing = !!(playlistId || collectionId || albumId) && !p;
  const playlistTab = !p && tab === 'playlists', albumTab = !p && tab === 'albums';
  const orderedIds = p?.trackIds ?? (tab === 'recent' ? lib.library.history : null);
  const selection = useMemo(() => {
    if (missing || albumTab || playlistTab) return [];
    if (album) return album.tracks;
    return orderedIds ? tracksInOrder(lib.tracks, orderedIds) : lib.tracks;
  }, [album, missing, albumTab, playlistTab, orderedIds, lib.tracks]);
  const view = useTrackFilters(selection, search), { tracks } = view;
  const lists = useMemo(() => {
    if (!playlistTab) return [];
    const terms = libraryTerms(search);
    return terms.length ? lib.playlists.filter(list => matchesLibraryText(list.name, terms)) : lib.playlists;
  }, [lib.playlists, playlistTab, search]);
  const displayedAlbums = useMemo(() => {
    if (!albumTab || !search) return albums;
    const terms = libraryTerms(search);
    return albums.filter(item => matchesLibraryText([item.name, item.artist, ...item.tracks.map(t => t.title)].join(' '), terms));
  }, [albumTab, search, albums]);
  const chosen = useMemo(() => selected.size && !pending ? tracks.filter(t => selected.has(t.id)) : [], [tracks, selected, pending]);
  const clearSelection = () => setSelected(new Set());
  const filtered = !!query.trim() || view.active;
  const reset = () => { setQuery(''); view.reset(); clearSelection(); };
  const play = () => { if (tracks.length) void player.playTrack(tracks[0], tracks); };
  const attempt = (action: () => void) => { try { action(); } catch (e) { lib.setNotice(e instanceof Error ? e.message : '操作未完成，请重试。'); } };
  const move = (track: Track, index: number) => { if (p && tracks[index]) attempt(() => lib.moveTrack(p.id, track.id, p.trackIds.indexOf(tracks[index].id))); };
  const toggle = (id: string) => setSelected(before => { const next = new Set(before); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  if (missing) return <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: musicPagePadding(width) }}>
    <Empty title={albumId ? '这张专辑已不在音乐库' : '这份歌单已不在音乐库'} subtitle="请返回音乐库查看现有内容。" />
    <Button variant="secondary" style={{ alignSelf: 'center' }} onPress={() => router.setParams({ playlistId: '', collectionId: '', albumId: '', filter: '' })}>返回音乐库</Button>
  </ScrollView>;

  // Keep a usable scroll viewport when a rotated window or large fonts make actions taller than the list.
  const inlineActions = height < 480 || largeText;
  const editing = <>
    {managing && <View style={{ backgroundColor: colors.canvas, borderBottomWidth: 1, borderColor: colors.line, padding: 12, gap: 8 }}>
      <View style={[ui.row, { gap: 10, justifyContent: 'space-between', flexWrap: 'wrap' }]}><Label style={{ fontWeight: '600' }}>已选择 {chosen.length} 首</Label><View style={[ui.row, { gap: 8, flexWrap: 'wrap', flexShrink: 1 }]}><Button icon={CheckSquare} variant="ghost" disabled={pending || !tracks.length} onPress={() => setSelected(chosen.length === tracks.length ? new Set() : new Set(tracks.map(t => t.id)))}>{chosen.length === tracks.length && tracks.length ? '取消全选' : '全选当前结果'}</Button><Button variant="secondary" onPress={() => { setManaging(false); setSelected(new Set()); }}>完成管理</Button></View></View>
      <View style={[ui.row, { gap: 8, flexWrap: 'wrap' }]}><Button icon={Plus} variant="secondary" disabled={!chosen.length} onPress={() => actions.addMany(chosen)}>加入歌单</Button>{p && own && <Button variant="ghost" disabled={!chosen.length} onPress={() => attempt(() => { lib.removeFromPlaylist(p.id, chosen.map(t => t.id)); setSelected(new Set()); })}>移出当前歌单</Button>}<Button icon={Trash2} variant="ghost" disabled={!chosen.length} onPress={() => actions.remove(chosen)}>从音乐库删除</Button></View>
    </View>}
    {sorting && <View style={{ backgroundColor: colors.canvas, borderBottomWidth: 1, borderColor: colors.line, padding: 12, gap: 4 }}><View style={[ui.row, { justifyContent: 'space-between' }]}><Label style={{ fontWeight: '600' }}>整理播放顺序</Label><Button variant="secondary" onPress={() => { setSorting(false); setDragging(false); }}>完成排序</Button></View><Label style={ui.muted}>拖动左侧手柄调整顺序，也可用上下箭头，或点击序号移到指定位置。</Label></View>}
  </>;
  return <View style={{ flex: 1, backgroundColor: colors.bg }}>
    {!inlineActions && editing}
    <FlatList<Track | Playlist> data={playlistTab ? lists : tracks} keyExtractor={item => item.id} scrollEnabled={!dragging}
      keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" initialNumToRender={12} maxToRenderPerBatch={12} windowSize={7}
      style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ paddingHorizontal: musicPagePadding(width), paddingTop: compact ? 6 : 20, paddingBottom: 32, width: '100%', maxWidth: 1200, alignSelf: 'center' }}
      renderItem={({ item, index }) => {
        if ('trackIds' in item) return <Pressable accessibilityRole="button" accessibilityLabel={`打开我的歌单 ${item.name}`} onPress={() => router.setParams({ playlistId: item.id, collectionId: '' })}
          style={({ pressed }) => [ui.row, { gap: 16, paddingVertical: 8, opacity: pressed ? .6 : 1 }]}>
          <Cover name={item.cover} size={64} /><View style={[ui.flex, { gap: 4 }]}>
            <Label numberOfLines={largeText ? undefined : 2} style={{ fontSize: 17, fontWeight: '600' }}>{item.name}</Label>
            <Label numberOfLines={largeText ? undefined : 2} style={ui.muted}>{item.trackIds.length} 首音乐 · {item.description || '我的私人收藏'}</Label>
          </View><ArrowUpRight size={20} color={colors.muted} />
        </Pressable>;
        if (managing) return <ManagedTrackRow track={item} selected={selected.has(item.id)} onSelect={() => toggle(item.id)} />;
        if (sorting) return <ReorderTrackRow track={item} index={index} total={tracks.length} onMove={to => move(item, to)}
          onPosition={() => { setPositionTrack(item); setPosition(String(index + 1)); setError(''); }} onDragging={setDragging} />;
        return <TrackRow track={item} tracks={tracks} index={index} onRemove={own ? () => attempt(() => lib.removeFromPlaylist(own.id, [item.id])) : undefined} />;
      }}
      ListHeaderComponent={<View>
        {inlineActions && editing}
        {!sorting && <LibraryHeader query={query} onSearch={value => { setQuery(value); clearSelection(); if (albumTab) setBookmark(); }} album={!!album} playlist={playlistTab} />}
        {p ? <View style={[ui.row, { gap: compact ? 16 : 28, marginBottom: 18 }]}>
          <Cover name={p.cover} size={compact ? (width < 360 || largeText ? 88 : 110) : 162} style={{ borderRadius: 10 }} />
          <View style={[ui.flex, { gap: 4 }]}>
            <Label style={{ fontSize: 12, color: colors.blue }}>{album ? '专辑' : own ? '我的歌单' : '精选歌单'}</Label>
            <Label accessibilityRole="header" style={[ui.title, compact && { fontSize: 24, lineHeight: 32 }]}>{p.name}</Label>
            {!!p.description && <Label style={ui.muted}>{p.description}</Label>}
          </View>
        </View> : <>
          <View style={[ui.row, { justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 6 }]}>
            <View style={{ gap: 4 }}>
              <Label accessibilityRole="header" style={[ui.title, compact && { fontSize: 25, lineHeight: 34 }]}>我的音乐库</Label>
              <Label style={ui.muted}>{lib.tracks.length} 首音乐 · {lib.playlists.length} 份歌单</Label>
            </View>
            <View style={ui.row}>
              <Tool icon={Upload} label="导入歌单" onPress={actions.importPlaylist} />
              <Tool icon={Plus} label="新建歌单" onPress={actions.create} />
            </View>
          </View>
          <View style={[ui.row, { justifyContent: compact ? 'space-between' : 'flex-start', gap: 4, flexWrap: 'wrap', borderBottomWidth: 1, borderColor: colors.line, marginBottom: 10 }]}>
            {(['tracks', 'playlists', 'recent', 'albums'] as const).map((t, i) =>
              <Pressable key={t} accessibilityRole="tab" accessibilityState={{ selected: tab === t }} onPress={() => router.setParams({ filter: t, albumId: '' })}
                style={{ paddingHorizontal: compact ? 4 : 20, minWidth: 44, minHeight: 48, justifyContent: 'center', borderBottomWidth: 2, borderColor: tab === t ? colors.blue : 'transparent' }}>
                <Label style={{ color: tab === t ? colors.blue : colors.muted, fontSize: 14, fontWeight: tab === t ? '600' : '400' }}>{['全部音乐', '我的歌单', '最近播放', '专辑'][i]}</Label>
              </Pressable>
            )}
          </View>
        </>}
        {albumTab ? <AlbumBrowser albums={displayedAlbums} initialAlbumId={bookmark?.id} onOpen={a => {
          setBookmark({ id: a.id, query: search });
          router.setParams({ albumId: a.id, playlistId: '', collectionId: '', filter: 'albums' });
        }} /> : !playlistTab && !sorting && <>
          <LibraryFilters view={view} playlist={!!own} onChange={clearSelection} />
          {!managing && <View style={[ui.row, { justifyContent: compact ? 'space-between' : 'flex-start', flexWrap: 'wrap', marginTop: 8, gap: compact ? 2 : 8 }]}>
            <Button icon={Play} onPress={play} disabled={!tracks.length || pending} style={{ paddingHorizontal: compact ? 8 : 20, borderRadius: 24 }}>{filtered ? '播放结果' : '播放全部'}</Button>
            {!p && <>
              <Tool icon={Upload} label="导入音乐" onPress={actions.importMusic} loading={actions.busy} />
              <Tool icon={Link} label="添加链接" onPress={actions.addURL} />
              <Tool icon={FolderOpen} label="本机文件" onPress={() => offline.show('files')} />
            </>}
            {own ? <>
              <Tool icon={Edit3} label="编辑歌单" onPress={() => actions.edit(own)} />
              <Tool icon={Download} label="导出此歌单" onPress={() => actions.exportPlaylist(own)} loading={actions.busy} />
            </> : p && !album && <Button icon={Plus} variant="secondary" onPress={() => attempt(() => { lib.createPlaylist(p.name, p.description, p.cover, p.trackIds); })}>收藏为我的歌单</Button>}
            <Tool icon={ListChecks} label="批量管理" onPress={() => setManaging(true)} disabled={pending || !tracks.length} />
            {own && <Tool icon={ArrowUpDown} label="调整顺序" disabled={filtered || pending || tracks.length < 2} onPress={() => setSorting(true)} />}
          </View>}
          {own && filtered && !managing && <Label style={ui.muted}>清空搜索和筛选后可调整顺序</Label>}
          <View style={[ui.row, { minHeight: 44, paddingHorizontal: width >= 768 ? 10 : 0, borderBottomColor: colors.line, borderBottomWidth: 1 }]}>
            <Label style={{ color: colors.muted, fontSize: 13, flex: 1 }}>{tab === 'recent' && !p ? '最近听过' : '歌曲'} · {view.summary}</Label>
            {width > 1100 && !largeText && <Label style={{ width: 210, color: colors.muted, fontSize: 12 }}>专辑</Label>}
            {width >= 600 && !largeText && <><View style={{ width: 48 }} /><Label style={{ width: 48, textAlign: 'center', color: colors.muted, fontSize: 12 }}>时长</Label><View style={{ width: 96 }} /></>}
          </View>
        </>}
      </View>}
      ListEmptyComponent={albumTab ? undefined : filtered ? <View style={{ alignItems: 'center' }}>
        <Empty title={playlistTab ? '没有匹配的歌单' : '没有匹配的音乐'} subtitle="换个关键词，或清空当前筛选再看看。" />
        <Button variant="secondary" onPress={reset}>清空搜索和筛选</Button>
      </View> : playlistTab ? <Empty title="第一份歌单，等你起名" subtitle="点击上方加号，新建一份歌单。" /> :
        <Empty title={tab === 'recent' && !p ? '还没有播放记录' : p ? '这份歌单还很安静' : '音乐库中还没有歌曲'}
          subtitle={p ? '在音乐库中点击歌曲旁的加号，把喜欢的音乐加入这里。' : '导入本地音频，或添加可以播放的音频链接。'} action={!p && tab !== 'recent' ? actions.importMusic : undefined} />}
    />
    <Sheet visible={!!positionTrack} title="移动到指定位置" onClose={() => setPositionTrack(null)}><Label>{positionTrack?.title}</Label><Field label={`新位置（1–${tracks.length}）`} value={position} onChangeText={setPosition} keyboardType="number-pad" maxLength={5} /><Label style={ui.muted}>输入序号，可直接跨越长歌单移动。</Label>{!!error && <Label style={{ color: colors.red }}>{error}</Label>}<Button onPress={() => { const n = Number(position); if (!Number.isInteger(n) || n < 1 || n > tracks.length) { setError(`请输入 1–${tracks.length} 之间的整数。`); return; } if (positionTrack) move(positionTrack, n - 1); setPositionTrack(null); }}>移动到这里</Button></Sheet>
  </View>;
}

export function FavoritesScreen() {
  const { colors, ui } = useTheme();
  const { width } = usePageDimensions(), lib = useLibrary(), p = usePlayer();
  const [query, setQuery] = useState(''), [searching, setSearching] = useState(false);
  const selection = useMemo(() => lib.tracks.filter(t => lib.favorites.has(t.id)), [lib.tracks, lib.favorites]);
  const search = useDeferredValue(query.trim());
  const view = useTrackFilters(selection, search), { tracks } = view;
  return <FlatList data={tracks} keyExtractor={t => t.id} style={{ flex: 1, backgroundColor: colors.bg }}
    initialNumToRender={12} maxToRenderPerBatch={12} windowSize={7} keyboardShouldPersistTaps="handled"
    contentContainerStyle={{ padding: musicPagePadding(width), width: '100%', maxWidth: 1200, alignSelf: 'center' }}
    renderItem={({ item, index }) => <TrackRow track={item} index={index} tracks={tracks} />}
    ListHeaderComponent={<View style={{ gap: 14 }}>
      <View style={[ui.row, { justifyContent: 'space-between' }]}>
        <MusicIcon icon={ArrowLeft} label="返回音乐库" onPress={() => router.navigate({ pathname: '/library', params: { playlistId: '', collectionId: '', albumId: '', filter: '' } })} />
        <MusicIcon icon={searching ? X : Search} label={searching ? '关闭收藏搜索' : '搜索已点赞的歌曲'} onPress={() => { setSearching(!searching); setQuery(''); }} />
      </View>
      {searching && <Field label="搜索已点赞的歌曲" value={query} onChangeText={setQuery} autoFocus placeholder="歌名、歌手或专辑" />}
      <View style={[ui.row, { gap: 16 }]}>
        <View style={{ width: 88, height: 88, backgroundColor: colors.blueLight, borderRadius: 10, alignItems: 'center', justifyContent: 'center' }}>
          <Heart size={37} color={colors.blue} fill={colors.blue} strokeWidth={1.4} />
        </View>
        <View style={[ui.flex, { gap: 4 }]}>
          <Label accessibilityRole="header" style={{ fontWeight: '700', fontSize: 24 }}>已点赞的歌曲</Label>
          <Label style={ui.muted}>那些一听，就想收藏的声音。</Label>
        </View>
      </View>
      <LibraryFilters view={view} liked />
      {!!tracks.length && <View style={[ui.row, { gap: 12, flexWrap: 'wrap', marginBottom: 12 }]}>
        <Button icon={Play} disabled={query.trim() !== search} onPress={() => void p.playTrack(tracks[0], tracks)} style={{ borderRadius: 24 }}>播放我的喜欢</Button>
        <Label style={ui.muted}>{view.summary}</Label>
      </View>}
    </View>}
    ListEmptyComponent={view.active || query.trim() ? <View style={{ alignItems: 'center' }}>
      <Empty title="没有匹配的收藏" subtitle="换个关键词，或清空当前筛选再看看。" />
      <Button variant="secondary" onPress={() => { view.reset(); setQuery(''); }}>清空搜索和筛选</Button>
    </View> : <Empty title="喜欢的声音，都留在这里" subtitle="点击歌曲旁的爱心，收藏让你心动的旋律。" />}
  />;
}
