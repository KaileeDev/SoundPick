import { ThemeToggle } from './AppearanceControls';
import { useTheme } from '../state/ThemeContext';
import React from 'react';
import { Pressable, TextInput, useWindowDimensions, View } from 'react-native';
import { Cloud, Search, X } from 'lucide-react-native';
import { router } from 'expo-router';
import { useLibrary } from '../state/LibraryContext';
import { IconButton, Label, Logo } from './ui';

export function ScreenHeader({ query, onSearch }: { query?: string; onSearch?: (value: string) => void }) {
  const { colors, ui, largeText, textScale, effectiveFontScale } = useTheme();
  const { width } = useWindowDimensions();
  const { syncConfig, syncStatus, storageError } = useLibrary();
  const compact = width < 768 || largeText;
  return <View style={{ gap: 24, marginBottom: 32 }}>
    {compact && <View style={[ui.row, { justifyContent: 'space-between' }]}><Logo small={largeText} /><View style={[ui.row, { gap: 8 }]}><ThemeToggle /><Pressable accessibilityRole="button" accessibilityLabel="打开同步设置" onPress={() => router.navigate('/settings')} style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.blueLight, alignItems: 'center', justifyContent: 'center' }}><Cloud size={20} color={colors.blue} /></Pressable></View></View>}
    <View style={[ui.row, { gap: 16, flexWrap: 'wrap' }]}>
      {onSearch ? <View style={[ui.row, { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: 12, minHeight: Math.ceil(48 * effectiveFontScale), paddingLeft: 17, paddingRight: 5, gap: 10, flex: 1, maxWidth: compact ? undefined : 430 }]}><Search size={19} color={colors.muted} /><TextInput selectionColor={colors.ink} accessibilityLabel="搜索音乐、歌手、歌单" value={query} onChangeText={onSearch} placeholder="搜索音乐、歌手、歌单" placeholderTextColor={colors.muted} style={{ flex: 1, minWidth: 0, minHeight: Math.ceil(48 * effectiveFontScale), fontSize: 14 * textScale, color: colors.ink }} returnKeyType="search" />{!!query && <IconButton icon={X} size={16} label="清空搜索" onPress={() => onSearch('')} style={{ width: 42, height: 42 }} />}</View> : <View style={ui.flex} />}
      {!compact && <><ThemeToggle /><Pressable accessibilityRole="button" onPress={() => router.navigate('/settings')} style={[ui.row, { marginLeft: 'auto', gap: 9, minHeight: 44 }]}><Cloud size={17} color={syncStatus === 'success' ? colors.green : colors.muted} /><Label style={{ fontSize: 12, color: colors.muted }}>{syncStatus === 'syncing' ? '正在同步' : syncConfig.enabled ? '我的音乐空间' : '开启多端同步'}</Label><View style={{ width: 34, height: 34, marginLeft: 12, borderRadius: 17, backgroundColor: colors.blueLight, justifyContent: 'center', alignItems: 'center' }}><Label style={{ color: colors.muted, fontSize: 12, fontWeight: '600' }}>我</Label></View></Pressable></>}
    </View>
    {!!storageError && <Pressable accessibilityRole="button" accessibilityLabel="查看存储恢复选项" onPress={() => router.navigate('/settings')} style={{ padding: 14, borderRadius: 12, backgroundColor: colors.redLight }}><Label style={{ color: colors.red, fontSize: 13 }}>{storageError}</Label></Pressable>}
  </View>;
}
