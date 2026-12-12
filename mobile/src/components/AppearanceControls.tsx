import React from 'react';
import { Pressable, View } from 'react-native';
import { Check, Monitor, Moon, Sun } from 'lucide-react-native';
import { usePlayerAppearance, useTheme } from '../state/ThemeContext';
import { Label, IconButton } from './ui';

export function ThemeToggle() {
  const theme = usePlayerAppearance(), { colors } = useTheme();
  return <IconButton icon={theme.dark ? Sun : Moon} label={theme.dark ? '播放器背景调亮' : '播放器背景调暗'} onPress={() => theme.setPreference(theme.dark ? 'light' : 'dark')} color={colors.muted} />;
}
export function AppearanceControls() {
  const theme = useTheme(), { colors, ui } = theme;
  return <View style={{ gap: 16, marginVertical: 24 }}>
    <Label accessibilityRole="header" style={ui.sectionTitle}>外观与阅读</Label><Label style={ui.muted}>界面统一使用深色，调整播放器底色明暗和文字大小。</Label>
    <Label style={{ fontSize: 14, fontWeight: '600' }}>播放器底色明暗</Label><View accessibilityRole="radiogroup" accessibilityLabel="播放器底色明暗" style={[ui.row, { gap: 10, flexWrap: 'wrap' }]}>{([{ id: 'system', name: '跟随系统', icon: Monitor }, { id: 'light', name: '浅色', icon: Sun }, { id: 'dark', name: '深色', icon: Moon }] as const).map(item => <Pressable key={item.id} accessibilityRole="radio" accessibilityLabel={`播放器底色：${item.name}`} aria-checked={theme.preference === item.id} accessibilityState={{ checked: theme.preference === item.id }} onPress={() => theme.setPreference(item.id)} style={({ pressed }) => [ui.row, { padding: 14, minHeight: 52, gap: 10, borderRadius: 14, borderWidth: 1, borderColor: theme.preference === item.id ? colors.blue : colors.line, backgroundColor: theme.preference === item.id ? colors.blueLight : colors.surface, opacity: pressed ? .6 : 1 }]}><item.icon size={20} color={theme.preference === item.id ? colors.blue : colors.muted} /><Label style={{ fontSize: 14, color: theme.preference === item.id ? colors.blue : colors.ink }}>{item.name}</Label>{theme.preference === item.id && <Check size={16} color={colors.blue} />}</Pressable>)}</View>
    <Label style={{ fontSize: 14, fontWeight: '600' }}>文字大小</Label><View accessibilityRole="radiogroup" accessibilityLabel="文字大小" style={[ui.row, { gap: 10, flexWrap: 'wrap' }]}>{([{ id: 'system', name: '跟随系统' }, { id: 'large', name: '较大' }, { id: 'larger', name: '特大' }] as const).map(item => <Pressable key={item.id} accessibilityRole="radio" accessibilityLabel={`文字大小：${item.name}`} aria-checked={theme.textSize === item.id} accessibilityState={{ checked: theme.textSize === item.id }} onPress={() => theme.setTextSize(item.id)} style={({ pressed }) => [{ paddingHorizontal: 18, paddingVertical: 12, minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: theme.textSize === item.id ? colors.blue : colors.line, backgroundColor: theme.textSize === item.id ? colors.blueLight : colors.surface, opacity: pressed ? .6 : 1 }]}><Label style={{ fontSize: 14, color: theme.textSize === item.id ? colors.blue : colors.ink }}>{item.name}</Label></Pressable>)}</View>
    <Label style={ui.muted}>明暗选项只调整封面取色播放器，队列、设置和歌单等页面保持深色。文字大小作用于所有页面，并继续响应系统字号。</Label>{!!theme.error && <Label accessibilityRole="alert" style={{ color: colors.red }}>{theme.error}</Label>}
  </View>;
}
