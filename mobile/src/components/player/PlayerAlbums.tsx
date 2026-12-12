import React, { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Animated, FlatList, Platform, Pressable, StyleSheet, View } from 'react-native';
import { ChevronDown, ListMusic, Play, SkipBack, SkipForward } from 'lucide-react-native';
import { LinearGradient } from 'expo-linear-gradient';
import type { Track } from '../../lib/model';
import { usePlayer } from '../../state/PlayerContext';
import { useTheme } from '../../state/ThemeContext';
import { IconButton, Label } from '../ui';
import { useTrackCover } from '../useTrackCover';
import { PlayerCover } from './PlayerArtwork';
import { PlayButton } from './PlayerControls';

function QueueCover({ track, size }: { track: Track; size: number }) {
  const cover = useTrackCover(track);
  return <PlayerCover cover={cover} size={size} radius={2} />;
}

const CoverLayer = createContext(0);
function SongCell({ index, style, children, onLayout, onFocusCapture }: { index: number; style?: React.ComponentProps<typeof View>['style']; children?: React.ReactNode; onLayout?: React.ComponentProps<typeof View>['onLayout']; onFocusCapture?: React.ComponentProps<typeof View>['onFocusCapture'] }) {
  const selected = useContext(CoverLayer);
  return <View onLayout={onLayout} onFocusCapture={onFocusCapture} style={[style, { zIndex: 10000 - Math.abs(index - selected) }]}>{children}</View>;
}

/** The historical component/test ID remains, but every card is one live queue entry. */
export function PlayerAlbums() {
  const p = usePlayer(), { ui, largeText } = useTheme();
  const tracks = p.queue, currentId = p.current.id;
  const [width, setWidth] = useState(0), [stageHeight, setStageHeight] = useState(0);
  const [selection, setSelection] = useState(() => ({ playbackId: currentId, trackId: currentId }));
  const selectedId = selection.playbackId === currentId ? selection.trackId : currentId;
  const positions = useMemo(() => new Map(tracks.map((track, i) => [track.id, i])), [tracks]);
  const index = positions.get(selectedId) ?? positions.get(currentId) ?? 0;
  const selected = tracks[index];
  // Follow actual song changes immediately, while ordinary playback ticks leave browsing alone.
  if (selection.playbackId !== currentId || selected && selection.trackId !== selected.id) {
    setSelection({ playbackId: currentId, trackId: selected?.id ?? currentId });
  }
  const [initialIndex] = useState(index), [scrollX] = useState(() => new Animated.Value(0));
  const list = useRef<FlatList<Track>>(null), activeId = useRef(selected?.id);
  const card = Math.max(112, Math.min(560, width * (width < 600 ? .72 : .42), stageHeight * .85));
  const step = Math.round(card * .7), signature = useMemo(() => JSON.stringify(tracks.map(track => track.id)), [tracks]);
  useLayoutEffect(() => { activeId.current = selected?.id; }, [selected?.id]);
  useLayoutEffect(() => {
    const target = Math.max(0, tracks.findIndex(track => track.id === activeId.current));
    scrollX.setValue(target * step);
    list.current?.scrollToOffset({ offset: target * step, animated: false });
    // Swiping changes selection, not these dependencies: never stop a swipe's momentum.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, step, signature, currentId, scrollX]);
  const handleScroll = useCallback((event: { nativeEvent: { contentOffset: { x: number } } }) => {
    const next = tracks[Math.max(0, Math.min(tracks.length - 1, Math.round(event.nativeEvent.contentOffset.x / step)))];
    if (next) setSelection(before => before.playbackId === currentId && before.trackId === next.id ? before : { playbackId: currentId, trackId: next.id });
  }, [tracks, step, currentId]);
  const play = (track: Track) => {
    if (track.id === currentId) { if (!p.playing && !p.loading) p.toggle(); }
    else void p.playTrack(track, tracks);
  };
  return <View testID="player-albums" style={{ flex: 1, minHeight: 0, backgroundColor: '#050505' }}>
    <View style={[ui.row, { paddingHorizontal: 20, paddingVertical: 8, gap: 12, backgroundColor: '#2B2924' }]}>
      <IconButton icon={ChevronDown} label="返回播放器" color="#FFFFFF" onPress={p.openPlayer} />
      <Label accessibilityRole="header" numberOfLines={1} style={{ flex: 1, color: '#C5CBD4', fontSize: 13, textAlign: 'center', letterSpacing: 3 }}>歌曲封面</Label>
      <IconButton icon={ListMusic} label="管理播放队列" color="#FFFFFF" onPress={p.openQueue} />
    </View>
    {!selected ? <View testID="song-covers-empty" style={{ flex: 1, padding: 24, gap: 12, alignItems: 'center', justifyContent: 'center' }}><Label style={{ color: '#FFFFFF', fontSize: 20, textAlign: 'center' }}>播放队列是空的</Label><Label style={{ color: '#C5CBD4', textAlign: 'center' }}>先选择歌曲，再来滑动浏览封面。</Label></View> : <>
      <View onLayout={event => { setWidth(event.nativeEvent.layout.width); setStageHeight(event.nativeEvent.layout.height); }} style={{ flex: 1, minHeight: 0, overflow: 'hidden', backgroundColor: '#111418' }}>
        <LinearGradient colors={['#2B2924', '#141411', '#050505']} style={StyleSheet.absoluteFill} />
        <CoverLayer.Provider value={index}>{!!width && <Animated.FlatList ref={list} CellRendererComponent={SongCell} testID="song-coverflow" horizontal data={tracks} extraData={index} initialScrollIndex={Math.min(initialIndex, tracks.length - 1)} keyExtractor={track => track.id} showsHorizontalScrollIndicator={false} snapToInterval={step} decelerationRate="fast" bounces={false} removeClippedSubviews={false} initialNumToRender={9} maxToRenderPerBatch={7} windowSize={7} getItemLayout={(_, i) => ({ length: step, offset: i * step, index: i })}
          style={{ height: stageHeight, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: (width - step) / 2, paddingTop: Math.max(8, (stageHeight - card) / 2 - 8), alignItems: 'center' }} scrollEventThrottle={16}
          onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], { useNativeDriver: Platform.OS !== 'web', listener: handleScroll })}
          renderItem={({ item, index: i }) => {
            const inputRange = [(i - 2) * step, (i - 1) * step, i * step, (i + 1) * step, (i + 2) * step];
            const rotateY = scrollX.interpolate({ inputRange, outputRange: ['-65deg', '-58deg', '0deg', '58deg', '65deg'], extrapolate: 'clamp' });
            const scale = scrollX.interpolate({ inputRange, outputRange: [.77, .83, 1, .83, .77], extrapolate: 'clamp' });
            const opacity = scrollX.interpolate({ inputRange, outputRange: [.5, .85, 1, .85, .5], extrapolate: 'clamp' });
            return <View style={{ width: step, height: card + 16, justifyContent: 'center', alignItems: 'center' }}>
              <Animated.View style={{ width: card, height: card, opacity, transform: [{ perspective: 1100 }, { rotateY }, { scale }] }}>
                <Pressable testID={`song-cover-${item.id}`} accessibilityRole="button" accessibilityLabel={`播放歌曲 ${item.title}，${item.artist}`} accessibilityHint="左右滑动只浏览，点击封面播放这首歌" aria-selected={i === index} accessibilityState={{ selected: i === index }} onPress={() => play(item)} style={({ pressed }) => ({ opacity: pressed ? .7 : 1, width: card, height: card, borderRadius: 3, borderWidth: 1, borderColor: 'rgba(255,255,255,.2)', shadowColor: '#000000', shadowOffset: { width: 0, height: 18 }, shadowRadius: 20, shadowOpacity: .38 })}>
                  <QueueCover track={item} size={card - 2} />
                  <LinearGradient pointerEvents="none" colors={['rgba(255,255,255,.18)', 'transparent', 'rgba(0,0,0,.12)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: .15 }} style={StyleSheet.absoluteFill} />
                </Pressable>
              </Animated.View>
            </View>;
          }} />}</CoverLayer.Provider>
      </View>
      <View style={{ alignItems: 'center', paddingHorizontal: 20, paddingTop: 4, paddingBottom: 12, gap: 2 }}>
        <Label testID="selected-song-title" accessibilityLiveRegion="polite" numberOfLines={largeText ? 3 : 2} style={{ color: '#FFFFFF', fontSize: 20, fontWeight: '600', textAlign: 'center' }}>{selected.title}</Label>
        <Label testID="selected-song-position" style={{ color: '#C5CBD4', fontSize: 13, textAlign: 'center' }}>{selected.artist} · {index + 1} / {tracks.length}{selected.id === currentId ? ' · 当前歌曲' : ''}</Label>
        <Label style={{ color: '#C5CBD4', fontSize: 12, textAlign: 'center' }}>左右滑动浏览，点击封面播放</Label>
        <View style={[ui.row, { gap: 24 }]}><IconButton icon={SkipBack} label="上一首" color="#C5CBD4" onPress={p.previous} />{selected.id === currentId ? <PlayButton tint="#FFFFFF" /> : <IconButton icon={Play} label={`播放所选歌曲 ${selected.title}`} color="#FFFFFF" filled size={26} onPress={() => play(selected)} />}<IconButton icon={SkipForward} label="下一首" color="#C5CBD4" onPress={p.next} /></View>
      </View>
    </>}
  </View>;
}
