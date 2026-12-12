import React, { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useLibrary } from '../state/LibraryContext';
import { useOffline } from '../state/OfflineContext';
import { useTheme } from '../state/ThemeContext';
import { isDevicePlayable } from '../lib/device-playable';
import { searchLibraryTracks, trackSummary } from '../lib/library-browse';
import type { Track } from '../lib/model';
import { Label } from './ui';
import { MusicChip } from './MusicUI';

const filterLabels = { device: '本机可听', liked: '已点赞', loose: '未入歌单' };
type Filter = keyof typeof filterLabels;

export function useTrackFilters(selection: Track[], query: string) {
  const { playlists, favorites } = useLibrary();
  const { inventory, byId } = useOffline();
  const [filters, setFilters] = useState<Partial<Record<Filter, boolean>>>({});
  const active = !!(filters.device || filters.liked || filters.loose);
  const playable = inventory.ready && !inventory.error;
  const filed = useMemo(() => {
    if (!filters.loose) return null;
    const ids = new Set<string>();
    for (const playlist of playlists) for (const id of playlist.trackIds) ids.add(id);
    return ids;
  }, [filters.loose, playlists]);
  const matches = useMemo(() => searchLibraryTracks(selection, query), [selection, query]);
  const tracks = useMemo(() => !active ? matches : matches.filter(track =>
    (!filters.device || (playable || track.source === 'demo') && isDevicePlayable(track, byId)) &&
    (!filters.liked || favorites.has(track.id)) &&
    !filed?.has(track.id)
  ), [active, matches, filters, favorites, filed, playable, byId]);
  const summary = useMemo(() => trackSummary(tracks), [tracks]);
  return {
    tracks, summary, active, filters,
    toggle: (filter: Filter) => setFilters(previous => ({ ...previous, [filter]: !previous[filter] })),
    reset: () => setFilters({}),
  };
}

export function LibraryFilters({ view, liked, playlist, onChange }: {
  view: ReturnType<typeof useTrackFilters>; liked?: boolean; playlist?: boolean; onChange?: () => void;
}) {
  const { inventory, refresh } = useOffline(), { ui, colors } = useTheme();
  return <View style={{ gap: 8 }}>
    <View style={[ui.row, { flexWrap: 'wrap', gap: 10, paddingVertical: 6 }]}>
      {(Object.keys(filterLabels) as Filter[]).map(filter =>
        (liked && filter === 'liked') || (playlist && filter === 'loose') ? null :
          <MusicChip key={filter} selected={view.filters[filter]} onPress={() => { view.toggle(filter); onChange?.(); }}>{filterLabels[filter]}</MusicChip>
      )}
    </View>
    {view.filters.device && (!inventory.ready || !!inventory.error) && <View style={[ui.row, { gap: 8 }]}>
      <Label style={[ui.muted, ui.flex]}>{inventory.error ? '本机文件检查失败，暂时只显示内置试听。' : '正在检查本机文件…'}</Label>
      {!!inventory.error && <Pressable accessibilityRole="button" onPress={() => void refresh()} style={{ minHeight: 44, justifyContent: 'center' }}>
        <Label style={{ color: colors.blue }}>重新检查</Label>
      </Pressable>}
    </View>}
  </View>;
}
