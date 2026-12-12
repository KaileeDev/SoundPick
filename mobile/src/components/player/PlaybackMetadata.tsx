import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { usePlayer } from '../../state/PlayerContext';
import { useTheme } from '../../state/ThemeContext';
import { platformNames } from '../../lib/sources';
import { Label, Sheet } from '../ui';
import { transparentColor } from '../../lib/player-palette';
const qualityNames: Record<string, string> = { '128k': '128 kbps', '320k': '320 kbps', flac: 'FLAC 无损', flac24bit: '24-bit FLAC' };
export function PlaybackMetadata({ compact = false, tint }: { compact?: boolean; tint?: string } = {}) {
  const [details, setDetails] = useState(false);
  const p = usePlayer(), { colors, ui } = useTheme(), info = p.streamInfo?.trackId === p.current.id ? p.streamInfo : null;
  const platform = info?.platform ?? p.current.platform;
  const source = info?.sourceName ?? (p.current.source === 'demo' ? '原创试听' : p.current.source === 'local' ? '本地文件' : p.current.source === 'url' ? '音频直链' : '待解析音源');
  const quality = info ? info.offline ? `离线 · ${qualityNames[info.quality] || info.quality}` : p.current.source === 'custom' ? `解析音质 ${qualityNames[info.quality] || info.quality}` : info.quality === '未知' ? '音质未知' : info.quality : p.current.source === 'demo' ? 'WAV' : p.current.source === 'local' ? '原文件' : '音质待解析';
  if (compact) return <><Pressable testID="player-compact-metadata" accessibilityRole="button" accessibilityLabel="查看播放信息" onPress={() => setDetails(true)} style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? .6 : 1 })}><View style={[ui.row, { flexWrap: 'wrap', gap: 5 }]}>{[platform ? platformNames[platform] : null, quality].filter(Boolean).map(item => <View key={item} style={{ borderWidth: 1, borderColor: tint ? transparentColor(tint, .18) : colors.line, backgroundColor: tint ? transparentColor(tint, .05) : colors.canvas, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 }}><Label style={{ fontSize: 11, color: tint ?? colors.muted }}>{item}</Label></View>)}</View></Pressable><Sheet visible={details} title="播放信息" onClose={() => setDetails(false)}><PlaybackMetadata /></Sheet></>;
  return <View style={{ gap: 8 }}><View style={[ui.row, { flexWrap: 'wrap', gap: 8 }]}>{[platform ? platformNames[platform] : null, quality].filter(Boolean).map(item => <View key={item} style={{ backgroundColor: colors.canvas, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 }}><Label style={{ fontSize: 12, color: colors.muted }}>{item}</Label></View>)}</View><Label testID="playing-source" style={{ color: colors.muted, fontSize: 12 }}>来源：{source}</Label>{p.current.source === 'custom' && <Label style={{ color: colors.muted, fontSize: 12 }}>音质为本次音源解析时的选择，实际文件以音源返回为准。</Label>}</View>;
}
