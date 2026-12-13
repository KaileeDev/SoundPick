import React, { useMemo, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { ChevronRight, Play, RefreshCw } from 'lucide-react-native';
import { isDevicePlayable } from '../lib/device-playable';
import { mixRandom, planListening } from '../lib/listening';
import { uniqueRecordings } from '../lib/recording-identity';
import { formatTime, Track } from '../lib/model';
import { useLibrary } from '../state/LibraryContext';
import { useOffline } from '../state/OfflineContext';
import { usePlayer } from '../state/PlayerContext';
import { Button, Cover, Label, Sheet } from './ui';
import { MusicChip, musicColors as c, MusicText } from './MusicUI';
import { useTheme } from '../state/ThemeContext';

const mixShadow = Platform.OS === 'ios'
  ? { shadowColor: '#000', shadowOffset: { width: -4, height: 4 }, shadowOpacity: .24, shadowRadius: 6 }
  : { boxShadow: '-4px 4px 12px rgba(0,0,0,.24)', overflow: 'hidden' as const };

function MixEditor({ tracks, close }: { tracks: Track[]; close: () => void }) {
  const { library, favorites } = useLibrary(), p = usePlayer(), { ui } = useTheme();
  const [minutes, setMinutes] = useState(tracks[0].source === 'demo' ? 3 : 15);
  const [choice, setChoice] = useState(() => ({ seed: Math.floor(Date.now() / 86400000), omit: '', first: '' }));
  const candidates = useMemo(() => tracks.filter(t => t.duration <= minutes * 60), [tracks, minutes]);
  const mix = useMemo(() => {
    // Reroll only on request or a change to the available catalogue.
    const pool = choice.omit && candidates.length > 1 ? candidates.filter(t => t.id !== choice.omit) : candidates;
    const planned = planListening({ tracks: pool, history: library.history, favorites, seconds: minutes * 60 }, mixRandom(choice.seed + 1));
    if (planned.length > 1 && planned[0].id === choice.first) planned.push(planned.shift()!);
    return planned;
  }, [candidates, library.history, favorites, minutes, choice]);
  const reroll = () => {
    // Exclude one previous pick when alternatives fit. When all songs fit,
    // change the starting song instead of promising a different selection.
    const omit = candidates.length > mix.length ? mix[choice.seed % mix.length].id : '';
    setChoice({ seed: choice.seed + 1, omit, first: omit ? '' : mix[0].id });
  };
  const duration = mix.reduce((sum, t) => sum + t.duration, 0);
  return <>
    <Label style={ui.muted}>留多少时间听歌？从本机挑完整的歌，优先选最近没听过的收藏。按标注时长组合，播完这组就停。</Label>
    <View style={[ui.row, { gap: 8, rowGap: 16, flexWrap: 'wrap' }]}>
      {[3, 5, 10, 15, 20, 30, 45, 60].map(n => <MusicChip key={n} selected={minutes === n} onPress={() => { setMinutes(n); setChoice({ ...choice, omit: '', first: '' }); }}>{n + ' 分钟'}</MusicChip>)}
    </View>
    {!mix.length ? <Label accessibilityRole="alert">没有能在这段时间内听完的歌曲，试试更长一点。</Label> : <>
      <View style={[ui.row, { justifyContent: 'space-between' }]}>
        <Label testID="mix-duration" style={{ fontSize: 17, fontWeight: '600' }}>{mix.length} 首 · {formatTime(duration)}</Label>
        {candidates.length > 1 && <Button icon={RefreshCw} variant="ghost" onPress={reroll}>{candidates.length > mix.length ? '换一组' : '换顺序'}</Button>}
      </View>
      <Button icon={Play} disabled={!p.ready} onPress={() => { close(); void p.playTrack(mix[0], mix, { mode: 'order', playOnce: true }); }}>按顺序播放这组</Button>
      {p.sleep && <Label style={ui.muted}>已有的定时关闭仍会生效。</Label>}
      <View testID="mix-preview" style={{ gap: 12 }}>{mix.map(track => <View key={track.id} style={[ui.row, { gap: 12 }]}>
        <Cover name={track.cover} size={44} style={{ borderRadius: 6 }} />
        <View style={ui.flex}><Label numberOfLines={1}>{track.title}</Label><Label numberOfLines={1} style={ui.muted}>{track.artist}</Label></View>
        <Label style={ui.muted}>{formatTime(track.duration)}</Label>
      </View>)}</View>
    </>}
  </>;
}

export function TimeMix({ padding, featured = false }: { padding: number; featured?: boolean }) {
  const { tracks } = useLibrary(), { byId, inventory } = useOffline(), [open, setOpen] = useState(false);
  const eligible = useMemo(() => {
    const known = tracks.filter(track => (track.source === 'demo' || inventory.ready && !inventory.error) && isDevicePlayable(track, byId) && track.duration >= 1 && track.duration <= 3600);
    const personal = known.filter(t => t.source !== 'demo');
    return personal.length ? uniqueRecordings(personal) : known;
  }, [tracks, byId, inventory.ready, inventory.error]);
  if (!eligible.length) return null;
  const preview = eligible.slice(0, 3);
  return <View style={{ paddingHorizontal: padding, marginTop: featured ? 8 : 26 }}>
    <Pressable accessibilityRole="button" accessibilityLabel="听一刻，按时间选歌" onPress={() => setOpen(true)}
      style={({ pressed }) => ({ flexDirection: 'row', gap: 16, alignItems: 'center', minHeight: featured ? 148 : 120, opacity: pressed ? .7 : 1 })}>
      <View style={{ width: 94 + (preview.length - 1) * 21, height: 106, marginLeft: 4 }}>
        {preview.map((track, i) => <View key={track.id} style={[mixShadow, { position: 'absolute', left: i * 21, top: 6, zIndex: i,
          transform: [{ rotate: ((i - (preview.length - 1) / 2) * 9) + 'deg' }], borderRadius: 9, borderWidth: 2,
          borderColor: c.bg }]}>
          <Cover name={track.cover} size={90} style={{ borderRadius: 7 }} />
        </View>)}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <MusicText style={{ color: c.muted, fontSize: 12 }}>{eligible.length} 首{eligible[0].source === 'demo' ? '原创试听' : '本机音乐'}</MusicText>
        <MusicText style={{ fontWeight: '700', fontSize: featured ? 28 : 23, lineHeight: featured ? 38 : 30 }}>听一刻</MusicText>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
          <MusicText style={{ color: c.green, fontSize: 14, lineHeight: 22, fontWeight: '600' }}>按时间选歌</MusicText>
          <ChevronRight size={16} color={c.green} />
        </View>
      </View>
    </Pressable>
    <Sheet title="听一刻" visible={open} onClose={() => setOpen(false)}>
      <MixEditor tracks={eligible} close={() => setOpen(false)} />
    </Sheet>
  </View>;
}
