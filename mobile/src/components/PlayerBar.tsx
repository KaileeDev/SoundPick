import React from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Heart, ListMusic, Maximize2, Volume2, VolumeX } from 'lucide-react-native';
import { usePlayer } from '../state/PlayerContext';
import { useLibrary } from '../state/LibraryContext';
import { useTheme } from '../state/ThemeContext';
import { Cover, IconButton, Label } from './ui';
import Slider from './PlatformSlider';
import { PlaybackButtons, PlaybackFeedback, PlayButton, ProgressLine, SeekBar } from './player/PlayerControls';
import { useVerticalSwipe } from './player/PlayerGestures';
import { MacGlass } from './mac/MacGlass';

export function PlayerBar({ compact, desktop = false }: { compact?: boolean; desktop?: boolean }) {
  const p = usePlayer(), library = useLibrary(), { colors, ui, largeText } = useTheme(), { width } = useWindowDimensions();
  const swipe = useVerticalSwipe('up', p.openPlayer);
  const small = !desktop && (compact || width < 1050 || largeText), liked = library.favorites.has(p.current.id);
  const desktopButton = desktop ? { width: 36, height: 36 } : undefined;
  return <View testID="player-bar" style={desktop ? { marginHorizontal: 10, marginBottom: 10, borderRadius: 16, backgroundColor: '#212226' } : { backgroundColor: colors.player, borderTopColor: colors.line, borderTopWidth: 1 }}>
    {desktop && <><LinearGradient pointerEvents="none" colors={['#303637', '#23262B', '#2D2C33']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ ...StyleSheet.absoluteFill, borderRadius: 16 }} /><MacGlass radius={16} /></>}
    {small && <ProgressLine />}
    <View style={[ui.row, { paddingHorizontal: desktop ? 14 : small ? 16 : 30, paddingVertical: desktop ? 5 : 8, minHeight: desktop ? 72 : small ? 76 : 100, gap: small || desktop ? 8 : 20 }]}>
      <View testID="mini-swipe" {...swipe} style={[ui.row, { gap: 12, flex: small ? 1 : undefined, width: small ? undefined : '24%', minHeight: 56, minWidth: 0 }]}><Pressable onPress={p.openPlayer} accessibilityRole="button" accessibilityLabel={`打开播放器，${p.current.title}`} style={{ minHeight: 56, justifyContent: 'center' }}><Cover track={p.current} size={desktop ? 42 : small ? 44 : 54} /></Pressable><View style={{ flex: 1, minWidth: 0, gap: 3 }}><Label onPress={p.openPlayer} numberOfLines={1} style={{ fontWeight: '600', fontSize: desktop ? 13 : 14 }}>{p.current.title}</Label><PlaybackFeedback compact fallback={!largeText ? `${p.current.artist} · ${p.current.source === 'demo' ? '原创试听' : p.current.source === 'local' ? '本地音乐' : '在线音乐'}` : undefined} /></View></View>
      {small ? <><PlayButton /><IconButton icon={ListMusic} label="播放队列" onPress={p.openQueue} /></> : <>
        <IconButton icon={Heart} label={liked ? '取消喜欢当前歌曲' : '喜欢当前歌曲'} color={liked ? colors.blue : colors.muted} filled={liked} size={19} onPress={() => library.toggleFavorite(p.current.id)} style={desktopButton} />
        <View style={{ flex: 1, maxWidth: 540, gap: desktop ? 0 : 4 }}><PlaybackButtons desktop={desktop} /><SeekBar /></View>
        <View style={[ui.row, { marginLeft: 'auto', gap: 2 }]}><IconButton icon={p.volume ? Volume2 : VolumeX} label={p.volume ? '静音' : '取消静音'} onPress={() => p.setVolume(p.volume ? 0 : .75)} size={19} style={desktopButton} />{(!desktop || width >= 900) && <Slider accessibilityLabel="音量" value={p.volume} minimumValue={0} maximumValue={1} onValueChange={p.setVolume} minimumTrackTintColor={colors.muted} maximumTrackTintColor={colors.line} thumbTintColor={colors.muted} style={{ width: 80, height: 32 }} />}<IconButton icon={Maximize2} label="展开播放器" onPress={p.openPlayer} size={18} style={desktopButton} /></View>
      </>}
    </View>
  </View>;
}
