import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, View } from 'react-native';
import { isMac, usePageDimensions } from '../lib/desktop';
import { router, useLocalSearchParams } from 'expo-router';
import { ArrowLeft, Check, Heart, MoreHorizontal, Play, RefreshCw } from 'lucide-react-native';
import { MusicChip, MusicIcon, MusicText, MUSIC_PAGE_WIDTH, musicColors as c, musicPagePadding } from '../components/MusicUI';
import { HorizontalShelf } from '../components/HorizontalShelf';
import { OnlinePlaylistCard, OnlinePlaylistCover, openOnlinePlaylist } from '../components/OnlinePlaylistShelves';
import { TrackPortrait } from '../components/MusicArtwork';
import { useActions } from '../components/LibraryActions';
import { useLibrary } from '../state/LibraryContext';
import { usePlayer } from '../state/PlayerContext';
import { getPlaylistCard, getPlaylistDetail, loadPlaylistDetail, useOnlineFeed, FeedQuery } from '../lib/online-playlist-cache';
import { ONLINE_PLAYLIST_CATEGORIES } from '../lib/online-playlists';
import { PlaylistImport } from '../lib/playlist-import';
import { Track } from '../lib/model';

type Params = { id?: string; playlistSource?: string; order?: string; category?: string; origin?: string };
const heading = { fontSize: 25, lineHeight: 36, fontWeight: '700' as const };
function Retry({ error, loading, retry }: { error: string; loading: boolean; retry: () => void }) {
  if (!error && !loading) return null;
  return <View style={{ paddingVertical: 24, gap: 10, alignItems: 'center' }}>
    {!!error && <MusicText accessibilityRole="alert" style={{ fontSize: 14, lineHeight: 21, color: c.muted, textAlign: 'center' }}>{error}</MusicText>}
    {loading ? <ActivityIndicator size="small" color={c.muted} /> : !!error && <Pressable accessibilityRole="button" accessibilityLabel="重试加载歌单" onPress={retry} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 8 }}><RefreshCw size={18} color={c.text} /><MusicText style={{ fontSize: 14 }}>重试</MusicText></Pressable>}
  </View>;
}
export function OnlinePlaylistsScreen() {
  const params = useLocalSearchParams<Params>();
  const query: FeedQuery = { order: params.order === 'recommend' || params.order === 'new' ? params.order : 'hot', category: ONLINE_PLAYLIST_CATEGORIES.find(value => value === params.category) || '全部' };
  return params.id ? <PlaylistDetail key={`${params.playlistSource}:${params.id}`} id={params.id} platform={params.playlistSource || ''} origin={params.origin} query={query} /> : <PlaylistBrowser query={query} />;
}
function PlaylistBrowser({ query }: { query: FeedQuery }) {
  const { width } = usePageDimensions(), padding = musicPagePadding(width), feed = useOnlineFeed(query);
  const available = Math.min(width, MUSIC_PAGE_WIDTH) - padding * 2;
  const columns = Math.max(2, Math.min(isMac ? 6 : 5, Math.floor((available + 20) / (isMac ? 150 : 180))));
  const size = (available - (columns - 1) * 20) / columns;
  const change = (patch: Partial<FeedQuery>) => router.setParams({ ...query, ...patch, id: '', playlistSource: '' });
  return <View testID="online-playlists" style={{ flex: 1, backgroundColor: c.bg }}>
    <View style={{ width: '100%', maxWidth: MUSIC_PAGE_WIDTH, alignSelf: 'center', paddingHorizontal: padding, paddingTop: 4, paddingBottom: 10, gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><MusicIcon icon={ArrowLeft} label="返回主页" onPress={() => router.navigate('/')} /><MusicText accessibilityRole="header" style={{ ...heading, flex: 1 }}>在线歌单</MusicText><MusicIcon icon={RefreshCw} label="刷新在线歌单" onPress={feed.refresh} size={22} /></View>
      <View style={{ flexDirection: 'row', gap: 8 }}>{[{ id: 'hot', name: '热门' }, { id: 'recommend', name: '精选' }].map(item => <MusicChip key={item.id} selected={query.order === item.id} onPress={() => change({ order: item.id as FeedQuery['order'], category: '全部' })}>{item.name}</MusicChip>)}</View>
      <HorizontalShelf accessibilityLabel="歌单分类" contentContainerStyle={{ gap: 8 }} style={{ flexGrow: 0 }}>{ONLINE_PLAYLIST_CATEGORIES.map(category => <MusicChip key={category} selected={query.category === category} onPress={() => change({ category, order: 'hot' })}>{category}</MusicChip>)}</HorizontalShelf>
      {feed.showingPicks && <MusicText style={{ color: c.muted, fontSize: 12, paddingTop: 2 }}>{feed.loading ? '正在更新在线歌单' : '在线更新暂不可用，当前显示公开精选'}</MusicText>}
    </View>
    <FlatList key={columns} testID="online-playlist-grid" data={feed.playlists} numColumns={columns} keyExtractor={item => `${item.platform}:${item.id}`} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: padding, paddingTop: 12, paddingBottom: isMac ? 28 : 156, maxWidth: MUSIC_PAGE_WIDTH, width: '100%', alignSelf: 'center' }} columnWrapperStyle={{ gap: 20 }} initialNumToRender={12} maxToRenderPerBatch={10} windowSize={5} onEndReached={feed.loadMore} onEndReachedThreshold={.6}
      renderItem={({ item }) => <View style={{ marginBottom: 26 }}><OnlinePlaylistCard item={item} size={size} onPress={() => openOnlinePlaylist(item, query, 'catalog')} /></View>}
      ListEmptyComponent={!feed.loading && !feed.error ? <View style={{ paddingVertical: 48, alignItems: 'center' }}><MusicText style={{ color: c.muted }}>这个分类暂时没有歌单。</MusicText></View> : undefined}
      ListFooterComponent={<>{!feed.showingPicks && <Retry error={feed.error} loading={feed.loading} retry={feed.retry} />}{!feed.loading && feed.hasMore && !feed.error && <Pressable accessibilityRole="button" accessibilityLabel="加载更多在线歌单" onPress={feed.loadMore} style={{ minHeight: 48, justifyContent: 'center', alignItems: 'center' }}><MusicText style={{ fontSize: 14 }}>加载更多</MusicText></Pressable>}</>}
    />
  </View>;
}
function PlaylistDetail({ id, platform, origin, query }: { id: string; platform: string; origin?: string; query: FeedQuery }) {
  const { width } = usePageDimensions(), padding = musicPagePadding(width), lib = useLibrary(), player = usePlayer(), actions = useActions();
  const card = getPlaylistCard(platform, id), [plan, setPlan] = useState<PlaylistImport | undefined>(() => getPlaylistDetail(platform, id));
  const [loading, setLoading] = useState(!plan), [error, setError] = useState(''), [saving, setSaving] = useState(false), [expanded, setExpanded] = useState(false);
  const request = useRef<AbortController | null>(null);
  const reload = async (refresh = false) => {
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    setLoading(true); setError('');
    try { const value = await loadPlaylistDetail(platform, id, controller.signal, refresh); if (!controller.signal.aborted) setPlan(value); }
    catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '歌单暂时无法打开，请重试。'); }
    finally { if (request.current === controller && !controller.signal.aborted) setLoading(false); }
  };
  useEffect(() => { const timer = setTimeout(() => void reload(), 0); return () => { clearTimeout(timer); request.current?.abort(); }; }, [platform, id]); // eslint-disable-line react-hooks/exhaustive-deps
  const playlist = plan?.playlists[0], tracks = useMemo(() => { const byId = new Map(plan?.tracks.map(track => [track.id, track])); return playlist ? playlist.trackIds.flatMap(id => byId.get(id) || []) : []; }, [playlist, plan]);
  const title = playlist?.name || card?.name || '在线歌单', cover = card?.cover || playlist?.cover || '';
  const total = Math.max(card?.trackCount || 0, plan?.total || 0, tracks.length);
  const partial = !!plan && (total > tracks.length || plan.failed > 0);
  const publicOnly = !!plan && (!card?.trackCount || partial);
  const saved = playlist && lib.playlists.find(p => p.id === playlist.id || p.id.startsWith(`${playlist.id}-`));
  const back = () => origin === 'catalog' ? router.setParams({ ...query, id: '', playlistSource: '', origin: 'home' }) : router.navigate('/');
  const save = () => {
    if (!plan || !playlist || !tracks.length || saving || saved) return;
    setSaving(true);
    try { lib.importPlan(plan); lib.setNotice(publicOnly ? `已收藏当前可读取的 ${tracks.length} 首歌曲` : '歌单已收藏到音乐库'); }
    catch (e) { setError(e instanceof Error ? e.message : '收藏失败，请重试。'); }
    finally { setSaving(false); }
  };
  const play = () => { if (tracks.length) void player.playTrack(tracks[0], tracks); };
  return <View testID="online-playlist-detail" style={{ flex: 1, backgroundColor: c.bg }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: padding, paddingTop: 4, width: '100%', maxWidth: MUSIC_PAGE_WIDTH, alignSelf: 'center' }}><MusicIcon icon={ArrowLeft} label={origin === 'catalog' ? '返回在线歌单' : '返回主页'} onPress={back} /><MusicText numberOfLines={1} style={{ flex: 1, fontSize: 16, fontWeight: '600' }}>歌单</MusicText><MusicIcon icon={RefreshCw} label="刷新这份在线歌单" onPress={() => void reload(true)} size={22} /></View>
    <FlatList data={tracks} keyExtractor={track => track.id} initialNumToRender={16} maxToRenderPerBatch={12} windowSize={7} contentContainerStyle={{ paddingHorizontal: padding, paddingBottom: isMac ? 28 : 156, width: '100%', maxWidth: MUSIC_PAGE_WIDTH, alignSelf: 'center' }}
      ListHeaderComponent={<View style={{ gap: 16, paddingTop: 18, marginBottom: 16 }}>
        <View style={{ alignItems: 'center', flexDirection: isMac ? 'row' : 'column', gap: isMac ? 24 : 14 }}>
          <OnlinePlaylistCover cover={cover} size={isMac ? 132 : Math.min(220, width * .5)} name={title} />
          <View style={{ flex: isMac ? 1 : undefined, minWidth: 0, alignItems: isMac ? 'flex-start' : 'center', gap: isMac ? 6 : 14 }}>
            <MusicText accessibilityRole="header" style={{ ...heading, textAlign: isMac ? 'left' : 'center' }}>{title}</MusicText>
            <MusicText style={{ color: c.muted, fontSize: 13, lineHeight: 20 }}>{card?.creator ? `${card.creator} · ` : ''}网易云音乐{plan ? ` · ${!card?.trackCount ? `当前可读取 ${tracks.length} 首` : partial ? `歌单 ${total} 首，当前可读取 ${tracks.length} 首` : `${tracks.length} 首歌曲`}` : ''}</MusicText>
          </View>
        </View>
        {!!card?.description && <Pressable accessibilityRole="button" accessibilityLabel={expanded ? '收起歌单简介' : '展开歌单简介'} onPress={() => setExpanded(!expanded)}><MusicText numberOfLines={expanded ? undefined : 3} style={{ color: c.muted, fontSize: 13, lineHeight: 21 }}>{card.description}</MusicText></Pressable>}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
          <Pressable accessibilityRole="button" accessibilityLabel={saved ? '已收藏这份歌单' : publicOnly ? `收藏当前可读取的 ${tracks.length} 首歌曲` : '收藏在线歌单'} disabled={!tracks.length || saving || !!saved} onPress={save} style={({ pressed }) => ({ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, opacity: !tracks.length ? .4 : pressed ? .65 : 1, flexShrink: 1 })}>{saved ? <Check size={23} color={c.green} /> : <Heart size={23} color={c.text} />}<MusicText style={{ fontSize: 14, color: saved ? c.green : c.text }}>{saved ? '已收藏' : publicOnly ? `收藏可读的 ${tracks.length} 首` : '收藏歌单'}</MusicText></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="播放在线歌单" disabled={!tracks.length} onPress={play} style={({ pressed }) => ({ width: 56, height: 56, borderRadius: 28, backgroundColor: c.green, alignItems: 'center', justifyContent: 'center', opacity: !tracks.length ? .4 : pressed ? .65 : 1 })}><Play size={27} color={c.bg} fill={c.bg} /></Pressable>
        </View>
        {!!saved && <Pressable accessibilityRole="button" accessibilityLabel="在音乐库查看已收藏歌单" onPress={() => router.navigate({ pathname: '/library', params: { playlistId: saved.id, albumId: '', collectionId: '', filter: '' } })} style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}><MusicText style={{ color: c.muted, fontSize: 13 }}>在音乐库查看</MusicText></Pressable>}
        {partial && <MusicText style={{ color: c.muted, fontSize: 13, lineHeight: 20 }}>平台目前只公开了部分曲目，播放和收藏使用当前可读取的歌曲。</MusicText>}
        <Retry error={error} loading={loading} retry={() => void reload(true)} />
      </View>}
      renderItem={({ item }) => <OnlineTrackRow track={item} tracks={tracks} onMore={() => actions.more(item)} />}
      ListEmptyComponent={plan && !loading && !error ? <MusicText style={{ paddingVertical: 24, color: c.muted, fontSize: 14 }}>这份歌单暂时没有可读取的歌曲。</MusicText> : undefined}
    />
  </View>;
}
function OnlineTrackRow({ track, tracks, onMore }: { track: Track; tracks: Track[]; onMore: () => void }) {
  const player = usePlayer();
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 72 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={`播放在线歌单歌曲 ${track.title}`} onPress={() => void player.playTrack(track, tracks)} style={({ pressed }) => ({ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, opacity: pressed ? .65 : 1 })}><TrackPortrait track={track} size={48} /><View style={{ flex: 1, minWidth: 0, gap: 3 }}><MusicText numberOfLines={1} style={{ fontSize: 16, lineHeight: 23, color: player.playing && player.current.id === track.id ? c.green : c.text }}>{track.title}</MusicText><MusicText numberOfLines={1} style={{ color: c.muted, fontSize: 13, lineHeight: 19 }}>{track.artist}</MusicText></View></Pressable>
    <MusicIcon icon={MoreHorizontal} label={`更多在线歌单歌曲 ${track.title}`} onPress={onMore} size={22} />
  </View>;
}
