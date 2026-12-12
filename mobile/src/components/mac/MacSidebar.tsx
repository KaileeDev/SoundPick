import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router, type Href } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { Disc3, FolderOpen, Heart, House, Library, ListMusic, Plus, Search, Settings2, type LucideIcon } from 'lucide-react-native';
import { useLibrary } from '../../state/LibraryContext';
import { macSidebarWidth } from '../../lib/desktop';
import { useActions } from '../LibraryActions';
import { Label, Logo } from '../ui';
import { MacGlass } from './MacGlass';

const LIBRARY_PARAMS = { playlistId: '', collectionId: '', albumId: '', filter: '' };

function SidebarRow({ icon: Icon, label, selected = false, onPress }: { icon: LucideIcon; label: string; selected?: boolean; onPress: () => void }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const tint = selected ? '#E4FFE9' : '#D8DADF';

  return <Pressable
    accessibilityRole="button"
    accessibilityLabel={label}
    accessibilityState={{ selected }}
    onHoverIn={() => setHovered(true)}
    onHoverOut={() => setHovered(false)}
    onFocus={() => setFocused(true)}
    onBlur={() => setFocused(false)}
    onPress={onPress}
    style={({ pressed }) => [styles.row, {
      backgroundColor: selected ? '#62DD8730' : hovered || pressed ? '#FFFFFF17' : 'transparent',
      borderColor: focused ? '#8DE4A9' : selected ? '#8DE4A93D' : 'transparent',
    }]}
  >
    <Icon size={17} color={selected ? '#8DE4A9' : '#BBBDC5'} strokeWidth={1.75} />
    <Label numberOfLines={1} style={{ color: tint, fontSize: 13, fontWeight: selected ? '600' : '500' }}>{label}</Label>
  </Pressable>;
}

export function MacSidebar({ state, emitter }: BottomTabBarProps) {
  const { width } = useWindowDimensions();
  const { playlists } = useLibrary();
  const { create, importPlaylist, importMusic } = useActions();
  const active = state.routes[state.index];
  const params = active.params as { playlistId?: string } | undefined;
  const activePlaylist = active.name === 'library' ? params?.playlistId : '';
  const navigate = (name: string, href: Href) => {
    const target = state.routes.find(route => route.name === name)?.key;
    const event = emitter.emit({ type: 'tabPress', target, canPreventDefault: true });
    if (!event.defaultPrevented) router.navigate(href);
  };

  return <View style={[styles.frame, { width: macSidebarWidth(width) }]}>
    <View style={styles.panel}>
      <LinearGradient pointerEvents="none" colors={['#343A3D', '#212529', '#27282D']} style={styles.materialBackdrop} />
      <MacGlass />
      <View style={styles.brand}><Logo /></View>
      <ScrollView contentContainerStyle={styles.navigation} showsVerticalScrollIndicator keyboardShouldPersistTaps="handled">
        <SidebarRow icon={House} label="主页" selected={active.name === 'index'} onPress={() => navigate('index', '/')} />
        <SidebarRow icon={Search} label="搜索" selected={active.name === 'search'} onPress={() => navigate('search', '/search')} />
        <SidebarRow icon={Disc3} label="在线歌单" selected={active.name === 'playlists'} onPress={() => navigate('playlists', { pathname: '/playlists', params: { id: '', playlistSource: '', order: 'hot', category: '全部' } })} />
        <View style={styles.rule} />
        <SidebarRow icon={Library} label="音乐库" selected={!activePlaylist && ['library', 'artist'].includes(active.name)} onPress={() => navigate('library', { pathname: '/library', params: LIBRARY_PARAMS })} />
        <SidebarRow icon={Heart} label="已点赞的歌曲" selected={active.name === 'favorites'} onPress={() => navigate('favorites', '/favorites')} />
        <SidebarRow icon={FolderOpen} label="导入本地音乐" onPress={importMusic} />
        <Label accessibilityRole="header" style={styles.sectionTitle}>我的歌单</Label>
        {playlists.map(playlist => <SidebarRow key={playlist.id} icon={ListMusic} label={playlist.name} selected={activePlaylist === playlist.id}
          onPress={() => navigate('library', { pathname: '/library', params: { ...LIBRARY_PARAMS, playlistId: playlist.id } })} />)}
        <SidebarRow icon={Plus} label="新建歌单" onPress={create} />
        <SidebarRow icon={FolderOpen} label="导入歌单" onPress={importPlaylist} />
      </ScrollView>
      <View style={styles.settings}>
        <SidebarRow icon={Settings2} label="设置" selected={active.name === 'settings'} onPress={() => navigate('settings', '/settings')} />
      </View>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  frame: { padding: 10, paddingRight: 0, paddingBottom: 8 },
  panel: { flex: 1, borderRadius: 18, backgroundColor: '#212226', padding: 10 },
  materialBackdrop: { ...StyleSheet.absoluteFill, borderRadius: 18 },
  brand: { paddingHorizontal: 8, paddingTop: 5, paddingBottom: 15 },
  navigation: { gap: 3, paddingBottom: 8 },
  row: { minHeight: 36, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 8, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 9 },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: '#FFFFFF23', marginHorizontal: 8, marginVertical: 9 },
  sectionTitle: { color: '#B3B5BE', fontSize: 11, fontWeight: '600', marginHorizontal: 10, marginTop: 12, marginBottom: 4 },
  settings: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#FFFFFF23', paddingTop: 7 },
});
