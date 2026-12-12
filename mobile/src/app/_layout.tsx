import { StartupUpdate } from '../components/StartupUpdate';
import React, { useMemo } from 'react';
import { ActivityIndicator, Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { router, ThemeProvider as RouterThemeProvider, DefaultTheme } from 'expo-router';
import { Tabs, type BottomTabBarProps } from 'expo-router/js-tabs';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Home, Library, Search, Settings2, X } from 'lucide-react-native';
import { LibraryProvider, useLibrary } from '../state/LibraryContext';
import { PlayerProvider, usePlayer } from '../state/PlayerContext';
import { SourcesProvider } from '../state/SourcesContext';
import { AppearanceProvider, MusicThemeProvider, useTheme } from '../state/ThemeContext';
import { LibraryActions } from '../components/LibraryActions';
import { IconButton, Label, Logo } from '../components/ui';
import { MusicProfileProvider } from '../state/MusicProfileContext';
import { PlayerBar } from '../components/PlayerBar';
import { PlayerOverlay } from '../components/player/PlayerOverlay';
import { OfflineProvider } from '../state/OfflineContext';
import { OfflineManager } from '../components/OfflineManager';
import { isMac } from '../lib/desktop';
import { MacSidebar } from '../components/mac/MacSidebar';

// eslint-disable-next-line @typescript-eslint/no-require-imports
if (Platform.OS === 'web') require('../web.css');
const items = [
  { name: 'index', label: '主页', icon: Home },
  { name: 'search', label: '搜索', icon: Search },
  { name: 'library', label: '音乐库', icon: Library },
  { name: 'settings', label: '设置', icon: Settings2 },
] as const;
function Navigation({ state, emitter }: BottomTabBarProps) {
  const { width } = useWindowDimensions(), { largeText } = useTheme();
  const active = state.routes[state.index], playback = usePlayer();
  const params = active.params as { playlistId?: string; collectionId?: string; albumId?: string; filter?: string } | undefined;
  const referencePage = active.name === 'index' || active.name === 'search' || active.name === 'playlists' || active.name === 'library' && !params?.playlistId && !params?.collectionId && !params?.albumId && !params?.filter;
  const showPlayer = !referencePage || playback.playing || playback.loading || playback.buffering || !!playback.error || !!playback.overlay;
  const navigate = (name: string) => {
    const event = emitter.emit({ type: 'tabPress', target: state.routes.find(r => r.name === name)?.key, canPreventDefault: true });
    if (!event.defaultPrevented) router.navigate(name === 'library' ? { pathname: '/library', params: { playlistId: '', collectionId: '', albumId: '', filter: '' } } : name === 'index' ? '/' : name === 'search' ? '/search' : '/settings');
  };
  const navItem = (item: typeof items[number]) => {
    const selected = active.name === item.name || item.name === 'index' && active.name === 'playlists' || item.name === 'library' && ['artist', 'favorites'].includes(active.name);
    return <Pressable key={item.name} accessibilityRole="tab" accessibilityLabel={item.label} aria-selected={selected} accessibilityState={{ selected }} onPress={() => navigate(item.name)} style={({ pressed }) => ({ flex: 1, alignItems: 'center', justifyContent: 'flex-end', gap: 4, minHeight: 56, paddingTop: 6, paddingBottom: 0, paddingHorizontal: 4, opacity: pressed ? .6 : 1 })}><item.icon size={25} color={selected ? '#FFFFFF' : '#A7A7A7'} fill={selected && item.name === 'index' ? '#FFFFFF' : 'none'} strokeWidth={selected ? 2 : 1.7} /><Label numberOfLines={largeText ? undefined : 1} style={{ textAlign: 'center', fontSize: 11, lineHeight: 16, color: selected ? '#FFFFFF' : '#A7A7A7', fontWeight: selected ? '600' : '400' }}>{item.label}</Label></Pressable>;
  };
  return <View style={referencePage ? { position: 'absolute', bottom: 0, left: 0, right: 0 } : { backgroundColor: '#111111' }}>{referencePage && <LinearGradient pointerEvents="none" colors={['#11111100', '#111111F2', '#111111']} locations={[0, .55, 1]} style={{ position: 'absolute', top: -48, bottom: 0, left: 0, right: 0 }} />}{showPlayer && <PlayerBar compact={width < 1050} />}<View style={{ flexDirection: 'row', alignItems: 'center', paddingTop: 2, paddingBottom: 0, width: '100%', maxWidth: 900, alignSelf: 'center' }}>{items.map(navItem)}</View></View>;
}
function UndoBanner() {
  const lib = useLibrary(), { colors, ui } = useTheme();
  if (!lib.undoAction) return null;
  return <View style={[ui.row, { backgroundColor: colors.blueLight, paddingHorizontal: 16, paddingVertical: 4, gap: 8 }]}><Label style={[ui.flex, { fontSize: 13 }]}>{lib.undoAction.label}</Label><Pressable accessibilityRole="button" accessibilityLabel="撤销删除" onPress={() => { try { lib.undo(); } catch (e) { lib.setNotice(e instanceof Error ? e.message : '撤销失败，请重试。'); } }} style={{ minWidth: 64, minHeight: 48, justifyContent: 'center', alignItems: 'center' }}><Label style={{ color: colors.blue, fontWeight: '600' }}>撤销</Label></Pressable><IconButton icon={X} label="关闭撤销提示" size={17} onPress={lib.dismissUndo} /></View>;
}
function Shell() {
  const { width } = useWindowDimensions(), { colors, dark, effectiveFontScale } = useTheme(), { notice } = useLibrary(), p = usePlayer();
  const navigationTheme = useMemo(() => ({ ...DefaultTheme, dark, colors: { ...DefaultTheme.colors, background: colors.bg, primary: colors.blue, card: colors.canvas, text: colors.ink, border: colors.line } }), [colors, dark]);
  return <RouterThemeProvider value={navigationTheme}>
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View aria-hidden={!!p.overlay} accessibilityElementsHidden={!!p.overlay} importantForAccessibility={p.overlay ? 'no-hide-descendants' : 'auto'} style={{ flex: 1 }}>
        <StartupUpdate />
        <UndoBanner />
        <Tabs tabBar={props => isMac ? <MacSidebar {...props} /> : <Navigation {...props} />}
          screenOptions={{ headerShown: false, tabBarPosition: isMac ? 'left' : 'bottom', animation: 'none', sceneStyle: { backgroundColor: '#111111' } }}>
          <Tabs.Screen name="index" options={{ title: '拾音 · 主页' }} />
          <Tabs.Screen name="search" options={{ title: '拾音 · 搜索' }} />
          <Tabs.Screen name="library" options={{ title: '拾音 · 音乐库' }} />
          <Tabs.Screen name="favorites" options={{ title: '拾音 · 已点赞的歌曲' }} />
          <Tabs.Screen name="artist" options={{ title: '拾音 · 艺人' }} />
          <Tabs.Screen name="playlists" options={{ title: '拾音 · 在线歌单' }} />
          <Tabs.Screen name="settings" options={{ title: '拾音 · 设置' }} />
        </Tabs>
        {isMac && <PlayerBar desktop />}
        {!!notice && <View pointerEvents="none" style={{ position: 'absolute', bottom: (isMac ? 98 : width >= 768 ? 120 : 165) * Math.min(effectiveFontScale, 1.5), left: 20, right: 20, alignItems: 'center' }}>
          <View accessibilityLiveRegion="polite" style={{ backgroundColor: colors.toast, borderRadius: 14, paddingHorizontal: 20, paddingVertical: 13, maxWidth: 600 }}><Label style={{ color: colors.onToast, fontSize: 13 }}>{notice}</Label></View>
        </View>}
      </View>
      <PlayerOverlay />
      <OfflineManager />
    </View>
  </RouterThemeProvider>;
}
function AppContent() {
  const { ready } = useLibrary(), theme = useTheme();
  if (!ready || !theme.ready) return <View style={{ flex: 1, backgroundColor: theme.colors.bg, alignItems: 'center', justifyContent: 'center', gap: 20 }}><Logo /><ActivityIndicator color={theme.colors.blue} /></View>;
  return <PlayerProvider><OfflineProvider><MusicProfileProvider><LibraryActions><Shell /></LibraryActions></MusicProfileProvider></OfflineProvider></PlayerProvider>;
}
function ThemedRoot() {
  return <SafeAreaView style={{ flex: 1, backgroundColor: '#111111' }}><StatusBar style="light" /><LibraryProvider><SourcesProvider><AppContent /></SourcesProvider></LibraryProvider></SafeAreaView>;
}
export default function App() { return <SafeAreaProvider><AppearanceProvider><MusicThemeProvider><ThemedRoot /></MusicThemeProvider></AppearanceProvider></SafeAreaProvider>; }
