import React, { memo, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, View } from 'react-native';
import { isMac, usePageDimensions } from '../lib/desktop';
import { router } from 'expo-router';
import { Disc3, RefreshCw } from 'lucide-react-native';
import { FeedQuery, rememberPlaylistCard, useOnlineFeed } from '../lib/online-playlist-cache';
import { OnlinePlaylist } from '../lib/online-playlists';
import { useTheme } from '../state/ThemeContext';
import { HorizontalShelf } from './HorizontalShelf';
import { MUSIC_PAGE_WIDTH, MusicText, musicColors as c, musicPagePadding } from './MusicUI';

export const HOME_PLAYLIST_SECTIONS: { title: string; query: FeedQuery }[] = [
  { title: '热门歌单', query: { order: 'hot', category: '全部' } },
  { title: '流行热播', query: { order: 'hot', category: '流行' } },
  { title: '放松一刻', query: { order: 'hot', category: '放松' } },
  { title: '华语精选', query: { order: 'hot', category: '华语' } },
];
const MAC_PLAYLIST_SECTIONS: typeof HOME_PLAYLIST_SECTIONS = [
  { title: '精选歌单', query: { order: 'recommend', category: '全部' } },
  { title: '粤语经典', query: { order: 'hot', category: '粤语经典' } },
  { title: '欧美歌单', query: { order: 'hot', category: '欧美' } },
  HOME_PLAYLIST_SECTIONS[3],
];
export function openOnlinePlaylist(item: OnlinePlaylist, query: FeedQuery, origin: 'home' | 'catalog' = 'home') {
  rememberPlaylistCard(item);
  router.navigate({ pathname: '/playlists', params: { id: item.id, playlistSource: item.platform, ...query, origin } });
}
export function OnlinePlaylistCover({ cover, size, name }: { cover: string; size: number; name: string }) {
  const [failed, setFailed] = useState('');
  return <View accessibilityLabel={name} style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden', flexShrink: 0, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center' }}>{cover && failed !== cover ? <Image source={{ uri: cover }} resizeMode="cover" onError={() => setFailed(cover)} style={{ width: size, height: size }} /> : <Disc3 color={c.muted} size={size * .4} strokeWidth={1.2} />}</View>;
}
export const OnlinePlaylistCard = memo(function OnlinePlaylistCard({ item, size, onPress }: { item: OnlinePlaylist; size: number; onPress: () => void }) {
  const { effectiveFontScale } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={`打开在线歌单 ${item.name}`} onPress={onPress} style={({ pressed }) => ({ width: size, gap: 7, opacity: pressed ? .65 : 1 })}>
    <OnlinePlaylistCover cover={item.cover} size={size} name={item.name} />
    <MusicText numberOfLines={2} style={{ fontSize: 14, lineHeight: 20, fontWeight: '600', minHeight: Math.ceil(40 * effectiveFontScale) }}>{item.name}</MusicText>
    <MusicText numberOfLines={2} style={{ color: c.muted, fontSize: 12, lineHeight: 18, minHeight: Math.ceil(36 * effectiveFontScale) }}>{item.description || (item.trackCount ? `${item.trackCount} 首歌曲` : item.creator || '在线歌单')}</MusicText>
  </Pressable>;
});
function PlaylistShelf({ title, query, primary, offline, onFailure, retryAll }: {
  title: string; query: FeedQuery; primary: boolean; offline: boolean; onFailure: (failed: boolean) => void; retryAll: () => void;
}) {
  const { width } = usePageDimensions(), padding = musicPagePadding(width);
  const { effectiveFontScale } = useTheme();
  const root = useRef<React.ElementRef<typeof View>>(null);
  const [visible, setVisible] = useState(Platform.OS !== 'web');
  useEffect(() => {
    if (Platform.OS !== 'web' || visible) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) { setVisible(true); observer.disconnect(); } }, { rootMargin: '300px' });
    observer.observe(root.current as unknown as HTMLElement); return () => observer.disconnect();
  }, [visible]);
  const feed = useOnlineFeed(query, visible), size = isMac ? (width < 700 ? 126 : 152) : width < 600 ? 164 : 192;
  const cardHeight = size + 14 + Math.ceil(40 * effectiveFontScale) + Math.ceil(36 * effectiveFontScale);
  const failed = !!feed.error && !feed.playlists.length;
  useEffect(() => { if (primary) onFailure(failed); }, [primary, onFailure, failed]);
  const all = () => router.navigate({ pathname: '/playlists', params: { ...query, id: '', playlistSource: '', origin: 'home' } });
  if (!primary && offline && failed) return null;
  if (primary && failed) return <View key="unavailable" style={{ gap: 8, paddingHorizontal: padding, marginTop: 24 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, justifyContent: 'space-between' }}>
      <MusicText accessibilityRole="header" style={{ fontSize: 22, lineHeight: 32, fontWeight: '700' }}>在线歌单</MusicText>
      <Pressable accessibilityRole="button" accessibilityLabel="重试在线歌单" onPress={retryAll}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 }}>
        <RefreshCw size={16} color={c.text} /><MusicText style={{ fontSize: 14 }}>重试</MusicText>
      </Pressable>
    </View>
    <MusicText accessibilityRole="alert" style={{ color: c.muted, fontSize: 13 }}>{feed.error}</MusicText>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
      {HOME_PLAYLIST_SECTIONS.map(section => <Pressable key={section.title} accessibilityRole="button" accessibilityLabel={'显示全部' + section.title}
        onPress={() => router.navigate({ pathname: '/playlists', params: { ...section.query, id: '', playlistSource: '', origin: 'home' } })}
        style={{ minHeight: 44, justifyContent: 'center' }}><MusicText style={{ fontSize: 14 }}>{section.title}</MusicText></Pressable>)}
    </View>
  </View>;
  return <View ref={root} testID={`online-shelf-${query.category}-${query.order}`} style={{ marginTop: isMac ? 22 : 30, minHeight: isMac || failed ? undefined : cardHeight + 60 }}>
    <View style={{ paddingLeft: padding, paddingRight: padding, minHeight: 44, marginBottom: failed ? 0 : 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <MusicText accessibilityRole="header" style={{ flex: 1, fontSize: 25, lineHeight: 36, fontWeight: '700' }}>{title}</MusicText>
      <Pressable accessibilityRole="button" accessibilityLabel={`显示全部${title}`} onPress={all} style={{ minHeight: 44, justifyContent: 'center' }}><MusicText style={{ fontSize: 13, lineHeight: 20, color: c.muted, fontWeight: '600' }}>显示全部</MusicText></Pressable>
    </View>
    {feed.playlists.length ? <HorizontalShelf accessibilityLabel={`${title}，左右滑动浏览更多歌单`} step={size + 20} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: padding, gap: 20 }}>
      {feed.playlists.slice(0, 8).map(item => <OnlinePlaylistCard key={`${item.platform}:${item.id}`} item={item} size={size} onPress={() => openOnlinePlaylist(item, query)} />)}
    </HorizontalShelf> : failed ? null : <View style={{ marginHorizontal: padding, minHeight: isMac ? 64 : cardHeight, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
      {feed.loading || !visible ? <><ActivityIndicator color={c.muted} size="small" /><MusicText style={{ color: c.muted, fontSize: 13 }}>正在加载歌单</MusicText></> : <><Disc3 size={30} color={c.muted} /><MusicText style={{ color: c.muted, fontSize: 13 }}>暂时没有可显示的歌单</MusicText></>}
    </View>}
    {!!feed.error && (feed.showingPicks
      ? <MusicText style={{ color: c.muted, fontSize: 12, paddingHorizontal: padding, marginTop: 4 }}>当前显示公开精选</MusicText>
      : <View style={{ paddingHorizontal: padding, paddingTop: 4, gap: 8, flexDirection: 'row', alignItems: 'center' }}><MusicText accessibilityRole="alert" style={{ color: c.muted, fontSize: 13, lineHeight: 20, flex: 1 }}>{feed.error}</MusicText><Pressable accessibilityRole="button" accessibilityLabel={`重试${title}`} onPress={feed.refresh} style={{ flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 44, alignSelf: 'flex-start' }}><RefreshCw size={15} color={c.text} /><MusicText style={{ fontSize: 13 }}>重试</MusicText></Pressable></View>)}
  </View>;
}
export const OnlinePlaylistShelves = memo(function OnlinePlaylistShelves() {
  const sections = isMac ? MAC_PLAYLIST_SECTIONS : HOME_PLAYLIST_SECTIONS;
  const [offline, setOffline] = useState(false), [revision, setRevision] = useState(0);
  return <View style={{ width: '100%', maxWidth: MUSIC_PAGE_WIDTH, alignSelf: 'center' }}>
    {sections.map((section, i) => <PlaylistShelf key={section.title + revision}
      {...section} offline={offline} primary={!isMac && i === 0} onFailure={setOffline} retryAll={() => setRevision(value => value + 1)} />)}
  </View>;
});
