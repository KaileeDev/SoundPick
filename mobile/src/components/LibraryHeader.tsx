import React from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { ArrowLeft, Cloud, Search, X } from 'lucide-react-native';
import { useLibrary } from '../state/LibraryContext';
import { useTheme } from '../state/ThemeContext';
import { usePageDimensions } from '../lib/desktop';
import { ThemeToggle } from './AppearanceControls';
import { IconButton, Label } from './ui';

export function LibraryHeader({ query, onSearch, album, playlist }: {
  query: string; onSearch: (value: string) => void; album?: boolean; playlist?: boolean;
}) {
  const { colors, ui, textScale, effectiveFontScale } = useTheme();
  const { width } = usePageDimensions();
  const { storageError, syncStatus, syncConfig } = useLibrary();
  const stacked = width / effectiveFontScale < 310;
  const back = album ? '返回专辑' : '返回我的音乐库';
  const sync = syncStatus === 'syncing' ? '正在同步' : syncConfig.enabled ? '我的音乐空间' : '开启多端同步';
  const search = <View style={[ui.row, {
    minHeight: Math.ceil(44 * effectiveFontScale), flex: stacked ? undefined : 1, minWidth: 0, maxWidth: 500,
    backgroundColor: colors.surface, borderRadius: 12, paddingLeft: 12, gap: 8,
  }]}>
    <Search size={17} color={colors.muted} />
    <TextInput accessibilityLabel="搜索音乐、歌手、歌单" value={query} onChangeText={onSearch}
      placeholder={playlist ? '搜索歌单' : width / effectiveFontScale < 360 ? '搜索歌曲' : '歌名、歌手或专辑'} autoCorrect={false}
      selectionColor={colors.ink} placeholderTextColor={colors.muted} returnKeyType="search"
      style={{ flex: 1, minWidth: 0, minHeight: Math.ceil(44 * effectiveFontScale), color: colors.ink, fontSize: 14 * textScale }} />
    {!!query && <IconButton icon={X} size={17} label="清空搜索" onPress={() => onSearch('')} style={{ width: 44, height: 44 }} />}
  </View>;
  return <View style={{ gap: 8, marginBottom: 20 }}>
    <View style={[ui.row, { marginHorizontal: -10, gap: 2 }]}>
      <IconButton icon={ArrowLeft} color={colors.ink} label={back} onPress={() => router.setParams({ playlistId: '', collectionId: '', albumId: '', filter: album ? 'albums' : '' })} />
      {!stacked && search}
      <View style={{ marginLeft: 'auto' }} />
      <ThemeToggle />
      <Pressable accessibilityRole="button" accessibilityLabel="打开同步设置" onPress={() => router.navigate('/settings')}
        style={({ pressed }) => [ui.row, { justifyContent: 'center', gap: 8, minWidth: 44, minHeight: 44, paddingHorizontal: 10, opacity: pressed ? .6 : 1 }]}>
        <Cloud size={21} color={syncStatus === 'success' ? colors.green : colors.muted} />
        {width / effectiveFontScale > 780 && <Label style={ui.muted}>{sync}</Label>}
      </Pressable>
    </View>
    {stacked && search}
    {!!storageError && <Pressable accessibilityRole="button" accessibilityLabel="查看存储恢复选项" onPress={() => router.navigate('/settings')} style={{ padding: 14, borderRadius: 12, backgroundColor: colors.redLight }}>
      <Label style={{ color: colors.red, fontSize: 13 }}>{storageError}</Label>
    </Pressable>}
  </View>;
}
