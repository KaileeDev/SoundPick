import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Download, FastForward, HardDrive, Heart, ListMusic, ChevronRight, Pause, Play, Plus, RefreshCw, Repeat, Repeat1, Rewind, Shuffle, SkipBack, SkipForward, X } from 'lucide-react-native';
import { router } from 'expo-router';
import Slider from '../PlatformSlider';
import { ListeningStatus, SegmentButton, SleepButton } from './ListeningTools';
import { usePlaybackClock, usePlayer } from '../../state/PlayerContext';
import { useTheme } from '../../state/ThemeContext';
import { useLibrary } from '../../state/LibraryContext';
import { formatTime } from '../../lib/model';
import { Button, IconButton, Label, Sheet } from '../ui';
import { useActions } from '../LibraryActions';
import { useOffline } from '../../state/OfflineContext';

export function SeekBar({ timeLabels = false, tint }: { timeLabels?: boolean; tint?: string }) {
  const { time, duration } = usePlaybackClock(), p = usePlayer(), { colors, ui } = useTheme();
  const timeText = (seconds: number) => tint ? formatTime(seconds).padStart(5, '0') : formatTime(seconds);
  const [draft, setDraft] = useState<{ id: string; seconds: number } | null>(null);
  const value = Math.min(draft?.id === p.current.id ? draft.seconds : time, duration);
  const show = (seconds: number) => setDraft({ id: p.current.id, seconds });
  const label = { fontSize: 12, color: tint ?? colors.muted, fontVariant: ['tabular-nums' as const] };
  return <View style={{ gap: 2 }}>
    <Slider key={p.current.id} testID={tint ? 'immersive-player-seek' : undefined} accessibilityLabel="播放进度"
      accessibilityValue={{ text: timeText(value) + ' / ' + timeText(duration) }} minimumValue={0} maximumValue={Math.max(duration, 1)}
      value={value} onSlidingStart={show} onValueChange={show} onSlidingCancel={() => setDraft(null)}
      onSlidingComplete={seconds => { setDraft(null); p.seek(seconds); }}
      minimumTrackTintColor={tint ?? colors.blue} maximumTrackTintColor={tint ? tint + '55' : colors.line} thumbTintColor={tint ?? colors.blue} style={{ height: 32, width: '100%' }} />
    {timeLabels && <View style={[ui.row, { justifyContent: 'space-between', gap: 6 }]}>
      <Label testID="elapsed-time" style={[label, draft && { fontWeight: '700', color: tint ?? colors.ink }]}>{timeText(value)}</Label>
      <ListeningStatus tint={tint} />
      <Label style={label}>{timeText(duration)}</Label>
    </View>}
  </View>;
}
export function ProgressLine() {
  const { time, duration } = usePlaybackClock(), { colors } = useTheme();
  return <View style={{ height: 2, backgroundColor: colors.line, width: '100%' }}><View style={{ width: `${duration ? Math.min(time / duration * 100, 100) : 0}%`, height: 2, backgroundColor: colors.blue }} /></View>;
}
export function PlayButton({ large = false, tint, desktop = false }: { large?: boolean; tint?: string; desktop?: boolean }) {
  const p = usePlayer(), { colors } = useTheme(), size = desktop ? 36 : large ? 64 : 48;
  return p.loading ? <Pressable accessibilityRole="button" accessibilityLabel="取消加载" onPress={p.cancel} style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={tint ?? colors.blue} /><X size={12} color={tint ?? colors.muted} style={{ position: 'absolute', right: 1, top: 1 }} /></Pressable> : <IconButton icon={p.playing ? Pause : Play} label={p.playing ? '暂停播放' : '开始播放'} onPress={p.toggle} disabled={!p.ready} color={tint ?? colors.onBlue} filled size={tint ? 44 : large ? 25 : 20} style={{ backgroundColor: tint ? 'transparent' : colors.blue, width: size, height: size, borderRadius: 40 }} />;
}
export function PlaybackButtons({ large = false, onQueue, tint, queueLabel = '播放队列', desktop = false }: { large?: boolean; onQueue?: () => void; tint?: string; queueLabel?: string; desktop?: boolean }) {
  const p = usePlayer(), { colors, ui } = useTheme();
  const modeLabel = { order: '顺序循环', repeat: '单曲循环', shuffle: '随机播放' }[p.mode];
  const ModeIcon = p.mode === 'shuffle' ? Shuffle : p.mode === 'repeat' ? Repeat1 : Repeat;
  const controlSize = desktop ? { width: 36, height: 36 } : undefined;
  return <View style={[ui.row, { justifyContent: tint || large ? 'space-between' : 'center', gap: tint || large ? 0 : 4, flexWrap: 'nowrap', width: tint || large ? '100%' : undefined, maxWidth: tint ? undefined : 410, alignSelf: 'center' }]}>
    <IconButton icon={ModeIcon} label={`播放模式：${modeLabel}`} color={tint ?? (p.mode === 'order' ? colors.muted : colors.blue)} onPress={() => p.setMode(p.mode === 'order' ? 'shuffle' : p.mode === 'shuffle' ? 'repeat' : 'order')} size={tint ? 25 : 19} style={controlSize} />
    <IconButton icon={tint ? Rewind : SkipBack} label="上一首" onPress={p.previous} size={tint ? 40 : large ? 25 : 20} color={tint ?? colors.ink} filled={!!tint} style={controlSize} />
    <PlayButton large={large} tint={tint} desktop={desktop} />
    <IconButton icon={tint ? FastForward : SkipForward} label="下一首" onPress={p.next} size={tint ? 40 : large ? 25 : 20} color={tint ?? colors.ink} filled={!!tint} style={controlSize} />
    <IconButton icon={ListMusic} label={queueLabel} onPress={onQueue ?? p.openQueue} size={tint ? 26 : 21} color={tint} style={controlSize} />
  </View>;
}
type ExtraAction = 'favorite' | 'add' | 'sleep' | 'offline' | 'segment';
export function ExtraControls({ tint, only }: { tint?: string; only?: ExtraAction[] } = {}) {
  const p = usePlayer(), lib = useLibrary(), actions = useActions(), offline = useOffline(), { colors, ui } = useTheme();
  const liked = lib.favorites.has(p.current.id);
  const show = (action: ExtraAction) => !only || only.includes(action);
  return <View style={[ui.row, { justifyContent: 'space-evenly', gap: tint ? 0 : 4, flexWrap: 'wrap' }]}>{show('favorite') && <IconButton icon={Heart} label={liked ? '取消喜欢当前歌曲' : '喜欢当前歌曲'} filled={liked} color={tint ?? (liked ? colors.blue : colors.muted)} size={tint && only?.length === 1 ? 30 : 21} onPress={() => lib.toggleFavorite(p.current.id)} />}{show('add') && <IconButton icon={Plus} label="当前歌曲添加到歌单" color={tint} onPress={() => { p.closeOverlay(); actions.add(p.current); }} />}{show('segment') && <SegmentButton tint={tint} />}{show('sleep') && <SleepButton tint={tint} />}{show('offline') && p.current.source !== 'demo' && <IconButton icon={p.current.source === 'local' || offline.byId.get(p.current.id)?.exists ? HardDrive : Download} color={tint} label={p.current.source === 'local' || offline.byId.get(p.current.id)?.exists ? '管理当前歌曲本机副本' : '保存当前歌曲离线副本'} onPress={() => { if (p.current.source === 'local' || offline.byId.get(p.current.id)?.exists) offline.show('files'); else offline.enqueue(p.current); }} />}</View>;
}
export function PlaybackFeedback({ compact = false, tint, fallback }: { compact?: boolean; tint?: string; fallback?: string }) {
  const p = usePlayer(), { colors, ui } = useTheme();
  const pending = p.loading || p.buffering;
  const currentId = p.current.id;
  const [visibleFor, setVisibleFor] = useState<string | null>(null), [details, setDetails] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisibleFor(pending ? currentId : null), pending ? 650 : 0);
    return () => clearTimeout(timer);
  }, [pending, currentId]);
  const color = tint ?? colors.muted;
  const message = p.phase.includes('匹配') ? p.phase : p.phase.includes('解析') ? '解析中…' : p.phase.includes('重试') ? '重试中…' : p.phase.includes('加载') ? '加载中…' : '缓冲中…';
  if (p.seekWarning && !p.error && !pending) return <Label accessibilityRole="alert" style={{ color, fontSize: 12 }}>{p.seekWarning}</Label>;
  if (!p.error && !(pending && visibleFor === p.current.id)) return fallback ? <Label numberOfLines={1} style={{ color, fontSize: 12 }}>{fallback}</Label> : null;
  const feedbackStyle = { gap: 6, minHeight: 20, minWidth: 0, maxWidth: compact ? 240 : 320 };
  if (!p.error) return <View testID="playback-feedback" accessibilityLiveRegion="polite" style={[ui.row, feedbackStyle, { alignSelf: 'flex-start' }]}>
    <ActivityIndicator size={12} color={color} />
    <Label numberOfLines={1} style={{ color, fontSize: compact ? 12 : 13, flexShrink: 1 }}>{message}</Label>
  </View>;
  const errorColor = tint ?? colors.red;
  // Keep the reason visible, including the length of short preview clips.
  const reason = p.error.split(/[，。；\n]/, 1)[0].trim() || '播放失败';
  const summary = reason.length <= 8 ? reason + '，查看详情' : reason;
  return <>
    <Pressable testID="playback-feedback" accessibilityLiveRegion="polite" accessibilityRole="button"
      accessibilityLabel="查看播放错误" accessibilityHint={p.error} onPress={() => setDetails(true)}
      hitSlop={{ top: 12, bottom: 12, left: 6, right: 6 }}
      style={({ pressed }) => [ui.row, feedbackStyle, { alignSelf: 'flex-start', opacity: pressed ? .6 : 1 }]}>
      <Label numberOfLines={1} style={{ color: errorColor, fontSize: compact ? 12 : 13, flexShrink: 1 }}>{summary}</Label>
      <ChevronRight size={14} color={errorColor} />
    </Pressable>
    <Sheet visible={details && !!p.error} title="播放遇到问题" onClose={() => setDetails(false)}>
      <Label>{p.error}</Label>
      <Button icon={RefreshCw} onPress={() => { setDetails(false); p.retry(); }}>重试播放</Button>
      <Button variant="secondary" onPress={() => { setDetails(false); p.next(); }}>播放下一首</Button>
      {p.current.source === 'custom' && <Button variant="ghost" onPress={() => { setDetails(false); p.closeOverlay(); router.navigate('/settings'); }}>切换音源</Button>}
    </Sheet>
  </>;
}
