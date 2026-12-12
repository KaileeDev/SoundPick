import { useTheme } from '../state/ThemeContext';
import React from 'react';
import { Pressable, View } from 'react-native';
import { usePageDimensions } from '../lib/desktop';
import { AudioLines, Heart, Plus, Minus, MoreHorizontal } from 'lucide-react-native';
import { Track, formatTime } from '../lib/model';
import { useLibrary } from '../state/LibraryContext';
import { usePlayer } from '../state/PlayerContext';
import { useActions } from './LibraryActions';
import { IconButton, Label } from './ui';
import { TrackPortrait } from './MusicArtwork';
import { LocalAudioStatus } from './OfflineManager';

export function TrackRow({ track, index, tracks, onRemove, ordered = false }: { track: Track; index: number; tracks: Track[]; onRemove?: () => void; ordered?: boolean }) {
  const { colors, ui, largeText } = useTheme();
  const library = useLibrary(), player = usePlayer(), actions = useActions();
  const { width } = usePageDimensions();
  const stacked = width < 350 || (largeText && width < 520);
  const active = player.current.id === track.id;
  const liked = library.favorites.has(track.id);
  return <View testID={`track-row-${track.id}`} style={[ui.row, { flexDirection: stacked ? 'column' : 'row', alignItems: stacked ? 'stretch' : 'center', minHeight: 80, borderBottomWidth: 1, borderBottomColor: colors.line, paddingVertical: 4, paddingHorizontal: width >= 768 ? 10 : 0, backgroundColor: active && player.playing ? colors.blueLight : 'transparent' }]}>
    <Pressable accessibilityRole="button" accessibilityLabel={`播放 ${track.title}`} onLongPress={() => actions.more(track)} onPress={() => void player.playTrack(track, tracks, ordered ? { mode: 'order' } : undefined)} style={({ pressed }) => [ui.row, !stacked && ui.flex, { gap: 14, opacity: pressed ? .55 : 1, minHeight: 72 }]}>
      {width >= 768 && !largeText && <View style={{ width: 22, alignItems: 'center' }}>{active && player.playing ? <AudioLines size={17} color={colors.blue} /> : <Label style={{ color: colors.muted, fontSize: 12 }}>{String(index + 1).padStart(2, '0')}</Label>}</View>}
      <TrackPortrait track={track} size={48} round={false} />
      <View style={{ flex: 1, gap: 3 }}><Label numberOfLines={largeText ? undefined : 1} style={{ fontSize: 15, fontWeight: '600', color: active && player.playing ? colors.blue : colors.ink }}>{track.title}</Label><Label numberOfLines={largeText ? undefined : 1} style={{ fontSize: 12, color: colors.muted, lineHeight: 18 }}>{track.artist}{width < 600 && track.source === 'demo' ? ' · 原创试听' : ''}</Label><LocalAudioStatus track={track} /></View>
      {width > 1100 && !largeText && <Label numberOfLines={largeText ? undefined : 1} style={{ width: 210, color: colors.muted, fontSize: 13 }}>{track.album}</Label>}
    </Pressable>
    <View style={[ui.row, { justifyContent: 'flex-end' }]}>
    {stacked && <Label style={[ui.muted, { marginRight: 'auto', marginLeft: 62 }]}>{track.duration ? formatTime(track.duration) : '—'}</Label>}
    <IconButton icon={Heart} label={`${liked ? '取消喜欢' : '喜欢'} ${track.title}`} color={liked ? colors.blue : colors.muted} filled={liked} size={18} onPress={() => { if (track.source === 'custom') library.ensureTrack(track); library.toggleFavorite(track.id); }} />
    {width >= 600 && !largeText && <Label style={{ width: 48, textAlign: 'center', color: colors.muted, fontSize: 12 }}>{track.duration ? formatTime(track.duration) : '—'}</Label>}
    <IconButton icon={onRemove ? Minus : Plus} label={onRemove ? `从歌单移除 ${track.title}` : `添加 ${track.title} 到歌单`} onPress={onRemove || (() => actions.add(track))} size={18} />
    <IconButton icon={MoreHorizontal} label={`更多操作 ${track.title}`} onPress={() => actions.more(track)} size={18} />
    </View>
  </View>;
}
