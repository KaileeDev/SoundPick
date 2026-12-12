import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Animated, FlatList, Platform, Pressable, StyleSheet, View } from 'react-native';
import { ArrowLeft, ArrowRight, ListMusic, Play } from 'lucide-react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Album } from '../lib/albums';
import { useTheme } from '../state/ThemeContext';
import { usePlayer } from '../state/PlayerContext';
import { Button, Cover, Empty, IconButton, Label } from './ui';
import { PlayButton } from './player/PlayerControls';

const CoverLayer = createContext(0);
function AlbumCell({ index, style, children, onLayout, onFocusCapture }: { index: number; style?: React.ComponentProps<typeof View>['style']; children?: React.ReactNode; onLayout?: React.ComponentProps<typeof View>['onLayout']; onFocusCapture?: React.ComponentProps<typeof View>['onFocusCapture'] }) {
  const selected = useContext(CoverLayer);
  return <View onLayout={onLayout} onFocusCapture={onFocusCapture} style={[style, { zIndex: 10000 - Math.abs(index - selected) }]}>{children}</View>;
}

export function AlbumBrowser({ albums, onOpen, fullscreen = false, initialAlbumId }: { albums: Album[]; onOpen: (album: Album) => void; fullscreen?: boolean; initialAlbumId?: string }) {
  const { reduceMotion, largeText, ui } = useTheme(), player = usePlayer();
  const [width, setWidth] = useState(0), [stageHeight, setStageHeight] = useState(0), [selectedId, setSelectedId] = useState<string | null>(() => initialAlbumId ?? albums.find(a => a.trackIds.includes(player.current.id))?.id ?? albums[0]?.id ?? null);
  const indexes = useMemo(() => new Map(albums.map((album, index) => [album.id, index])), [albums]);
  const index = selectedId ? indexes.get(selectedId) ?? 0 : 0;
  const album = albums[index];
  const [initialIndex] = useState(index);
  const list = useRef<FlatList<Album>>(null), [scrollX] = useState(() => new Animated.Value(0));
  const activeId = useRef<string | null>(selectedId);
  useLayoutEffect(() => { activeId.current = selectedId; }, [selectedId]);
  const card = fullscreen ? Math.max(112, Math.min(560, width * (width < 600 ? .72 : .42), stageHeight * .85)) : Math.min(320, Math.max(160, width * .57));
  const step = Math.round(card * (fullscreen ? .7 : .56));

  const handleScroll = useCallback((event: { nativeEvent: { contentOffset: { x: number } } }) => {
    const next = albums[Math.max(0, Math.min(albums.length - 1, Math.round(event.nativeEvent.contentOffset.x / step)))];
    if (next) setSelectedId(before => before === next.id ? before : next.id);
  }, [albums, step]);
  useEffect(() => {
    const selected = activeId.current ? indexes.get(activeId.current) ?? 0 : 0;
    scrollX.setValue(selected * step);
    list.current?.scrollToOffset({ offset: selected * step, animated: false });
    // Only data/layout changes reset the offset; a swipe must keep its momentum.
  }, [width, step, indexes, scrollX]);
  if (!album) return <Empty title="还没有匹配的专辑" subtitle="导入带有专辑标签的音乐，专辑会自动整理在这里。也可以清空搜索再看看。" />;
  const select = (next: number) => {
    const target = Math.max(0, Math.min(albums.length - 1, next));
    setSelectedId(albums[target].id);
    // WebKit's smooth programmatic scrolling can defer scroll events in embedded views.
    // Gestures still drive the transforms continuously on every platform.
    list.current?.scrollToOffset({ offset: target * step, animated: Platform.OS !== 'web' && !reduceMotion });
  };
  return <View testID="album-browser" style={{ flex: fullscreen ? 1 : undefined, minHeight: 0, gap: fullscreen ? 0 : 18, marginBottom: fullscreen ? 0 : 24 }}>
    {!fullscreen && <View style={[ui.row, { justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }]}><Label style={{ fontSize: 18, fontWeight: '600' }}>我的专辑 · {albums.length}</Label><Label style={ui.muted}>左右滑动，翻阅你的专辑</Label></View>}
    <View onLayout={e => { setWidth(e.nativeEvent.layout.width); setStageHeight(e.nativeEvent.layout.height); }} style={{ flex: fullscreen ? 1 : undefined, minHeight: 0, borderRadius: fullscreen ? 0 : 24, overflow: 'hidden', backgroundColor: '#111418' }}>
      <LinearGradient colors={fullscreen ? ['#2B2924', '#141411', '#050505'] : ['#36383C', '#191B20', '#0E1014']} style={StyleSheet.absoluteFill} />
      <CoverLayer.Provider value={index}>{!!width && <Animated.FlatList ref={list} CellRendererComponent={AlbumCell} testID="album-coverflow" horizontal data={albums} initialScrollIndex={Math.min(initialIndex, albums.length - 1)} keyExtractor={item => item.id} showsHorizontalScrollIndicator={false} snapToInterval={step} decelerationRate="fast" bounces={false} removeClippedSubviews={false} initialNumToRender={9} maxToRenderPerBatch={7} windowSize={7} getItemLayout={(_, i) => ({ length: step, offset: i * step, index: i })}
        style={{ height: fullscreen ? stageHeight : card + 72, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: (width - step) / 2, paddingTop: fullscreen ? Math.max(8, (stageHeight - card) / 2 - 8) : 40, alignItems: 'center' }} scrollEventThrottle={16}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], { useNativeDriver: Platform.OS !== 'web', listener: handleScroll })}
        renderItem={({ item, index: i }) => {
          const inputRange = [(i - 2) * step, (i - 1) * step, i * step, (i + 1) * step, (i + 2) * step];
          const rotateY = scrollX.interpolate({ inputRange, outputRange: ['-65deg', '-58deg', '0deg', '58deg', '65deg'], extrapolate: 'clamp' });
          const scale = scrollX.interpolate({ inputRange, outputRange: [.77, .83, 1, .83, .77], extrapolate: 'clamp' });
          const opacity = scrollX.interpolate({ inputRange, outputRange: [.5, .85, 1, .85, .5], extrapolate: 'clamp' });
          return <View style={{ width: step, height: card + 16, justifyContent: 'center', alignItems: 'center', zIndex: albums.length - Math.abs(i - index) }}>
            <Animated.View style={{ width: card, height: card, opacity, transform: [{ perspective: 1100 }, { rotateY }, { scale }] }}>
              <Pressable accessibilityRole="button" accessibilityLabel={`${i === index ? '打开' : '选择'}专辑 ${item.name}，${item.artist}`} accessibilityState={{ selected: i === index }} onPress={() => i === index ? onOpen(item) : select(i)} style={({ pressed }) => ({ opacity: pressed ? .7 : 1, width: card, height: card, borderRadius: 3, borderWidth: 1, borderColor: 'rgba(255,255,255,.2)', shadowColor: '#000000', shadowOffset: { width: 0, height: 18 }, shadowRadius: 20, shadowOpacity: .38 })}>
                <Cover track={item.tracks[0]} size={card - 2} style={{ borderRadius: 2 }} />
                <LinearGradient pointerEvents="none" colors={['rgba(255,255,255,.18)', 'transparent', 'rgba(0,0,0,.12)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: .15 }} style={StyleSheet.absoluteFill} />
              </Pressable>
            </Animated.View>
          </View>;
        }} />}</CoverLayer.Provider>
      {!fullscreen && <View style={{ alignItems: 'center', paddingHorizontal: 24, paddingTop: 12, paddingBottom: 24, gap: 6 }}>
        <Label testID="selected-album-name" accessibilityLiveRegion="polite" numberOfLines={largeText ? undefined : 2} style={{ color: '#FFFFFF', fontSize: 23, fontWeight: '600', textAlign: 'center' }}>{album.name}</Label>
        <Label style={{ color: '#C5CBD4', fontSize: 13, textAlign: 'center' }}>{album.artist} · {album.tracks.length} 首</Label>
        <View style={[ui.row, { gap: 16, marginTop: 12 }]}><IconButton icon={ArrowLeft} label="上一张专辑" color="#FFFFFF" disabled={index === 0} onPress={() => select(index - 1)} /><Label style={{ color: '#C5CBD4', fontSize: 12 }}>{index + 1} / {albums.length}</Label><IconButton icon={ArrowRight} label="下一张专辑" color="#FFFFFF" disabled={index === albums.length - 1} onPress={() => select(index + 1)} /></View>
      </View>}
    </View>
    {fullscreen ? <View style={{ alignItems: 'center', paddingHorizontal: 20, paddingTop: 4, paddingBottom: 16, gap: 2, backgroundColor: '#050505' }}><Pressable accessibilityRole="button" accessibilityLabel="查看专辑歌曲" onPress={() => onOpen(album)} style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? .6 : 1 })}><Label testID="selected-album-name" accessibilityLiveRegion="polite" numberOfLines={largeText ? 3 : 2} style={{ color: '#FFFFFF', fontSize: 20, fontWeight: '600', textAlign: 'center' }}>{album.name}</Label></Pressable><Label style={{ color: '#C5CBD4', fontSize: 13, textAlign: 'center' }}>{album.artist} · {album.tracks.length} 首</Label><View style={[ui.row, { gap: 24 }]}><IconButton icon={ArrowLeft} label="上一张专辑" color="#C5CBD4" disabled={index === 0} onPress={() => select(index - 1)} />{album.trackIds.includes(player.current.id) ? <PlayButton tint="#FFFFFF" /> : <IconButton icon={Play} label={`播放专辑 ${album.name}`} color="#FFFFFF" filled size={26} onPress={() => void player.playTrack(album.tracks[0])} />}<IconButton icon={ArrowRight} label="下一张专辑" color="#C5CBD4" disabled={index === albums.length - 1} onPress={() => select(index + 1)} /></View></View> : <View style={[ui.row, { justifyContent: 'center', gap: 12, flexWrap: 'wrap' }]}><Button icon={ListMusic} variant="secondary" onPress={() => onOpen(album)}>查看专辑歌曲</Button><Button icon={Play} onPress={() => void player.playTrack(album.tracks[0], album.tracks)}>播放这张专辑</Button></View>}
  </View>;
}
