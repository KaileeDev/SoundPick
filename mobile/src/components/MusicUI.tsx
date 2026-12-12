import React from 'react';
import { Pressable, TextProps, View } from 'react-native';
import { LucideIcon, UserRound } from 'lucide-react-native';
import { Cover, Label } from './ui';
import { useMusicProfile } from '../state/MusicProfileContext';
import { isMac } from '../lib/desktop';
export { MusicThemeProvider as MusicTheme } from '../state/ThemeContext';

export const musicColors = { bg: '#111111', card: '#282828', text: '#FFFFFF', muted: '#A7A7A7', green: '#1ED760' };
export const musicPagePadding = (width: number) => isMac ? (width < 720 ? 20 : 28) : width < 768 ? 16 : 36;
export const MUSIC_PAGE_WIDTH = 1200;
export function MusicText({ style, ...props }: TextProps) { return <Label {...props} style={[{ color: musicColors.text }, style]} />; }
export function RoundCover({ cover, size, name }: { cover: string; size: number; name?: string }) {
  if (!cover) return <View accessibilityLabel={name} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#333333', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><UserRound color="#A7A7A7" size={size * .46} strokeWidth={1.3} /></View>;
  return <Cover name={cover} size={size} label={name} style={{ borderRadius: size / 2 }} />;
}
export function ProfileAvatar({ size = 32 }: { size?: number }) {
  const { profile, editProfile } = useMusicProfile();
  return <Pressable accessibilityRole="button" accessibilityLabel="编辑个人资料和头像" onPress={editProfile} hitSlop={{ left: 6, right: 6 }} style={({ pressed }) => ({ width: size, minHeight: 44, alignItems: 'flex-start', justifyContent: 'center', flexShrink: 0, opacity: pressed ? .65 : 1 })}>
    {profile.avatar ? <RoundCover cover={profile.avatar} size={size} name="个人头像" /> : <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#D5B99A', alignItems: 'center', justifyContent: 'center' }}><MusicText style={{ color: '#171717', fontSize: size * .45, fontWeight: '700' }}>{profile.name.slice(0, 1)}</MusicText></View>}
  </Pressable>;
}
export function MusicIcon({ icon: Icon, label, onPress, size = 25 }: { icon: LucideIcon; label: string; onPress: () => void; size?: number }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => ({ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? .6 : 1 })}><Icon size={size} color={musicColors.text} strokeWidth={1.8} /></Pressable>;
}
export function MusicChip({ children, selected, onPress }: { children: string; selected?: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: !!selected }} onPress={onPress} hitSlop={{ top: 6, bottom: 6 }} style={({ pressed }) => ({ minHeight: 32, paddingHorizontal: 16, paddingVertical: 6, borderRadius: 24, justifyContent: 'center', backgroundColor: selected ? musicColors.green : '#303030', opacity: pressed ? .65 : 1 })}><MusicText style={{ fontSize: 14, lineHeight: 20, color: selected ? '#111111' : '#FFFFFF' }}>{children}</MusicText></Pressable>;
}
export function MusicPageTitle({ title, children }: React.PropsWithChildren<{ title: string }>) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }}><ProfileAvatar /><MusicText accessibilityRole="header" style={{ fontSize: 25, lineHeight: 36, fontWeight: '700', flex: 1 }}>{title}</MusicText><View style={{ flexDirection: 'row', gap: 6, marginRight: -10 }}>{children}</View></View>;
}
