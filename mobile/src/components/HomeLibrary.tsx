import React, { useMemo } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { ArrowUpRight, Clock3, Heart, Play, Plus, Upload } from 'lucide-react-native';
import { router } from 'expo-router';
import { useLibrary } from '../state/LibraryContext';
import { usePlaybackClock, usePlayer } from '../state/PlayerContext';
import { useTheme } from '../state/ThemeContext';
import { homeLibrary } from '../lib/home-library';
import { formatTime } from '../lib/model';
import { Button, Cover, Label } from './ui';
import { TrackRow } from './TrackRow';
import { useActions } from './LibraryActions';

function ContinueCard() {
  const p = usePlayer(), clock = usePlaybackClock(), lib = useLibrary(), actions = useActions(), { colors, ui, largeText } = useTheme(), { width } = useWindowDimensions();
  const valid = lib.tracks.some(t => t.id === p.current.id), first = !lib.library.history.length && clock.time === 0;
  if (!valid) return <View style={{ padding: 24, backgroundColor: colors.canvas, borderRadius: 20, gap: 12 }}><Label style={ui.sectionTitle}>把第一首音乐带进来</Label><Label style={ui.muted}>导入设备里的音频，或连接你的自定义音源。</Label><Button icon={Upload} onPress={actions.importMusic} style={{ alignSelf: 'flex-start' }}>导入音乐</Button></View>;
  const vertical = width < 700 || largeText;
  return <View testID="home-continue" style={{ flexDirection: vertical ? 'column' : 'row', gap: vertical ? 20 : 30, backgroundColor: colors.canvas, borderRadius: 24, padding: vertical ? 22 : 28, marginBottom: 8 }}>
    <Pressable accessibilityRole="button" accessibilityLabel="查看当前歌曲与歌词" onPress={p.openPlayer} style={{ alignSelf: vertical ? 'flex-start' : 'center' }}><Cover track={p.current} size={vertical ? 136 : 206} style={{ borderRadius: 16 }} /></Pressable>
    <View style={{ flex: 1, minWidth: 0, gap: 12, justifyContent: 'center' }}><Label style={{ color: colors.blue, fontSize: 12, fontWeight: '600' }}>{p.playing ? '正在聆听' : first ? '从这一首开始' : '继续播放'}</Label><Label accessibilityRole="header" style={{ fontSize: vertical ? 25 : 30, fontWeight: '700', lineHeight: vertical ? 35 : 42 }}>{p.current.title}</Label><Label style={ui.muted}>{p.current.artist} · {p.current.album}</Label><Label testID="home-saved-position" style={{ fontSize: 12, color: colors.muted }}>{p.playing ? '音乐正在播放' : clock.time > 0 ? `上次停在 ${formatTime(clock.time)}` : '准备好了，听一首喜欢的。'} · 队列 {p.queue.length} 首</Label>
      <View style={[ui.row, { gap: 10, flexWrap: 'wrap', marginTop: 4 }]}><Button icon={Play} onPress={p.toggle}>{p.playing ? '暂停播放' : first ? '开始聆听' : '继续播放'}</Button><Button variant="secondary" onPress={p.openPlayer}>打开播放器</Button></View>
    </View>
  </View>;
}
function SectionTitle({ title, count, onMore }: { title: string; count?: number; onMore?: () => void }) {
  const { colors, ui } = useTheme();
  return <View style={[ui.row, { justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 12 }]}><View style={[ui.row, { gap: 10, flexWrap: 'wrap' }]}><Label accessibilityRole="header" style={ui.sectionTitle}>{title}</Label>{count !== undefined && <Label style={{ fontSize: 12, color: colors.muted }}>{count} {title === '我的歌单' ? '份' : '首'}</Label>}</View>{onMore && <Pressable accessibilityRole="button" accessibilityLabel={`查看全部${title}`} onPress={onMore} style={[ui.row, { minHeight: 48, gap: 6 }]}><Label style={{ color: colors.blue, fontSize: 13 }}>查看全部</Label><ArrowUpRight size={17} color={colors.blue} /></Pressable>}</View>;
}
function QuietEmpty({ icon: Icon, text, action, label }: { icon: typeof Heart; text: string; action?: () => void; label?: string }) {
  const { colors, ui } = useTheme();
  return <View style={{ borderTopWidth: 1, borderColor: colors.line, paddingVertical: 24, gap: 12 }}><View style={[ui.row, { gap: 12 }]}><Icon size={22} color={colors.muted} /><Label style={ui.muted}>{text}</Label></View>{action && label && <Button variant="ghost" onPress={action} style={{ alignSelf: 'flex-start' }}>{label}</Button>}</View>;
}
export function HomeLibrary() {
  const lib = useLibrary(), actions = useActions(), { colors, ui, largeText } = useTheme(), { width } = useWindowDimensions();
  const data = useMemo(() => homeLibrary(lib.library), [lib.library]);
  const columns = width >= 1280 && !largeText ? 4 : width >= 950 && !largeText ? 3 : width >= 560 && !largeText ? 2 : 1;
  return <View style={{ gap: 28, paddingBottom: 12 }}>
    <View style={{ gap: 8 }}><Label accessibilityRole="header" style={[ui.title, { fontSize: width < 600 ? 27 : 32 }]}>今天，听点喜欢的。</Label><Label style={ui.muted}>你的收藏、歌单与播放时光，都在这里。</Label></View><ContinueCard />
    <View><SectionTitle title="我的歌单" count={data.playlists.length} onMore={() => router.navigate({ pathname: '/library', params: { filter: 'playlists', playlistId: '', collectionId: '' } })} />
      {data.playlists.length ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>{data.playlists.slice(0, 4).map(playlist => <Pressable key={playlist.id} accessibilityRole="button" accessibilityLabel={`打开我的歌单 ${playlist.name}`} onPress={() => router.navigate({ pathname: '/library', params: { playlistId: playlist.id, collectionId: '' } })} style={({ pressed }) => [{ width: columns === 1 ? '100%' : `${(100 / columns) - 2}%`, flexDirection: columns === 1 ? 'row' : 'column', gap: 12, paddingBottom: 8, opacity: pressed ? .6 : 1 }]}><Cover name={playlist.cover} size={columns === 1 ? 80 : undefined} style={columns === 1 ? undefined : { width: '100%', aspectRatio: 1.25, borderRadius: 14 }} /><View style={{ gap: 4, flex: 1, minWidth: 0 }}><Label numberOfLines={largeText ? undefined : 2} style={{ fontSize: 15, fontWeight: '600' }}>{playlist.name}</Label><Label style={{ fontSize: 12, color: colors.muted }}>{playlist.trackIds.length} 首音乐</Label></View></Pressable>)}</View> : <QuietEmpty icon={Plus} text="把喜欢的旋律放在一起，建立第一份歌单。" action={actions.create} label="新建歌单" />}
    </View>
    <View><SectionTitle title="最近收藏" count={data.favorites.length} onMore={() => router.navigate('/favorites')} />{data.favorites.length ? data.favorites.slice(0, 5).map((track, index) => <TrackRow key={track.id} track={track} tracks={data.favorites} index={index} />) : <QuietEmpty icon={Heart} text="点亮歌曲旁的爱心，喜欢的音乐会留在这里。" action={() => router.navigate('/library')} label="去音乐库找歌" />}</View>
    <View><SectionTitle title="最近播放" count={data.recent.length} onMore={() => router.navigate({ pathname: '/library', params: { filter: 'recent', playlistId: '', collectionId: '' } })} />{data.recent.length ? data.recent.slice(0, 6).map((track, index) => <TrackRow key={track.id} track={track} tracks={data.recent} index={index} />) : <QuietEmpty icon={Clock3} text="听过的音乐会按最近播放顺序出现在这里。" />}</View>
  </View>;
}
