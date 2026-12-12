import React, { useState } from 'react';
import { ActivityIndicator, Image, ImageStyle, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleProp, StyleSheet, Text, TextInput, TextInputProps, TextProps, useWindowDimensions, View, ViewStyle } from 'react-native';
import { LucideIcon, X, AudioLines, Plus } from 'lucide-react-native';
import { artwork } from '../data/catalog';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../state/ThemeContext';
import { useHighResolutionCover } from './useHighResolutionCover';
import { useTrackCover } from './useTrackCover';
import type { Track } from '../lib/model';

export function Label({ children, style, ...props }: TextProps) {
  const { colors, textScale } = useTheme();
  const supplied = StyleSheet.flatten(style) || {}, fontSize = supplied.fontSize ?? 15;
  const lineHeight = supplied.lineHeight ?? Math.ceil(fontSize * 1.48);
  return <Text {...props} style={[{ color: colors.ink, ...(supplied.flex === undefined ? { flexShrink: 1 } : {}) }, style, { fontSize: fontSize * textScale, lineHeight: lineHeight * textScale }]}>{children}</Text>;
}
export function IconButton({ icon: Icon, label, onPress, color, size = 21, style, selected, disabled, filled = false }: { icon: LucideIcon; label: string; onPress: () => void; color?: string; size?: number; style?: StyleProp<ViewStyle>; selected?: boolean; disabled?: boolean; filled?: boolean }) {
  const { colors } = useTheme(), tint = color ?? colors.muted;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} aria-disabled={disabled} accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 24, opacity: disabled ? .35 : pressed ? .55 : 1 }, style]}><Icon size={size} color={tint} strokeWidth={1.8} fill={filled ? tint : 'none'} /></Pressable>;
}
export function Button({ children, onPress, icon: Icon, variant = 'primary', style, loading, disabled }: { children: React.ReactNode; onPress: () => void; icon?: LucideIcon; variant?: 'primary' | 'secondary' | 'ghost'; style?: StyleProp<ViewStyle>; loading?: boolean; disabled?: boolean }) {
  const { colors } = useTheme(); const primary = variant === 'primary', tint = colors.ink;
  return <Pressable accessibilityRole="button" aria-disabled={disabled || loading} accessibilityState={{ disabled: disabled || loading, busy: loading }} disabled={disabled || loading} onPress={onPress} style={({ pressed }) => [{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, paddingHorizontal: 20, minHeight: 48, paddingVertical: 10, maxWidth: '100%', flexShrink: 1, borderRadius: 12, borderWidth: variant === 'ghost' ? 0 : 1, borderColor: primary ? colors.ink : colors.line, backgroundColor: variant === 'ghost' ? 'transparent' : colors.surface, opacity: pressed || disabled ? .6 : 1 }, style]}>{loading ? <ActivityIndicator size="small" color={tint} /> : Icon ? <Icon size={18} strokeWidth={1.8} color={tint} /> : null}<Label style={{ color: tint, fontSize: 14, fontWeight: '600', flexShrink: 1, textAlign: 'center' }}>{children}</Label></Pressable>;
}
type CoverProps = { size?: number; style?: StyleProp<ImageStyle>; label?: string }
  & ({ name: string; track?: never } | { track: Track; name?: never });
export function Cover({ name: provided, track, size, style, label }: CoverProps) {
  const { colors } = useTheme(); const [failed, setFailed] = useState<string[]>([]);
  const trackCover = useTrackCover(track);
  const name = provided ?? trackCover;
  const largeCover = useHighResolutionCover(name, !!size && size >= 128);
  const external = /^https:\/\//.test(name) || /^data:image\/jpeg;base64,[A-Za-z0-9+/=]{1,12000}$/.test(name);
  const image = external ? [largeCover, name].find(uri => !failed.includes(uri)) : undefined;
  return <View accessibilityLabel={label} accessible={!!label} style={[{ width: size, height: size, borderRadius: 10, backgroundColor: colors.cover, overflow: 'hidden' }, style as StyleProp<ViewStyle>]}><Image source={artwork[name] || (image ? { uri: image } : artwork.coast)} onError={() => { if (image) setFailed(before => before.includes(image) ? before : [...before, image]); }} resizeMode="cover" style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' }} /></View>;
}
export function Logo({ small = false }: { small?: boolean }) {
  const { colors, ui } = useTheme();
  return <View style={[ui.row, { gap: 10, flexShrink: 1 }]}><View style={{ width: 38, height: 38, backgroundColor: colors.blue, borderRadius: 12, alignItems: 'center', justifyContent: 'center' }}><AudioLines size={23} color={colors.onBlue} strokeWidth={2} /></View>{!small && <Label style={{ fontSize: 23, fontWeight: '700', color: colors.ink, letterSpacing: 1 }}>拾音</Label>}</View>;
}
export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const { colors, ui, textScale, effectiveFontScale } = useTheme();
  return <View style={{ gap: 8, minWidth: 0 }}><Label style={{ fontWeight: '500', fontSize: 14 }}>{label}</Label><TextInput {...props} selectionColor={colors.ink} accessibilityLabel={label} placeholderTextColor={colors.muted} style={[ui.input, { fontSize: 15 * textScale, minHeight: Math.ceil(48 * effectiveFontScale) }, props.style]} /></View>;
}
export function Sheet({ visible, title, onClose, children, wide }: React.PropsWithChildren<{ visible: boolean; title: string; onClose: () => void; wide?: boolean }>) {
  const { width, height } = useWindowDimensions(), inset = useSafeAreaInsets(), { colors, ui, reduceMotion } = useTheme();
  if (!visible) return null;
  return <Modal supportedOrientations={['portrait', 'portrait-upside-down', 'landscape', 'landscape-left', 'landscape-right']} visible transparent animationType={reduceMotion ? 'none' : 'fade'} onRequestClose={onClose}><KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: width < 600 ? 'flex-end' : 'center', alignItems: 'center', backgroundColor: colors.overlay, paddingTop: inset.top + 12, paddingHorizontal: width < 600 ? 0 : 24 }}><Pressable accessibilityLabel="关闭弹窗" onPress={onClose} style={StyleSheet.absoluteFill} /><View accessibilityViewIsModal style={{ backgroundColor: colors.surface, width: '100%', minHeight: 0, flexShrink: 1, maxWidth: wide ? 760 : 480, maxHeight: height - inset.top - 24, borderRadius: 24, borderBottomLeftRadius: width < 600 ? 0 : 24, borderBottomRightRadius: width < 600 ? 0 : 24, paddingBottom: inset.bottom + 20, overflow: 'hidden' }}><View style={[ui.row, { paddingLeft: 24, paddingRight: 12, paddingTop: 12, paddingBottom: 8 }]}><Label accessibilityRole="header" style={[ui.sectionTitle, ui.flex]}>{title}</Label><IconButton icon={X} label="关闭" onPress={onClose} /></View><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 4, gap: 20 }}>{children}</ScrollView></View></KeyboardAvoidingView></Modal>;
}
export function Empty({ title, subtitle, action }: { title: string; subtitle: string; action?: () => void }) {
  const { colors, ui } = useTheme();
  return <View style={{ alignItems: 'center', padding: 24, gap: 12 }}><View style={{ backgroundColor: colors.blueLight, borderRadius: 24, padding: 20 }}><AudioLines size={32} color={colors.blue} /></View><Label style={{ fontSize: 18, fontWeight: '600', marginTop: 8, textAlign: 'center' }}>{title}</Label><Label style={[ui.muted, { textAlign: 'center', maxWidth: 400 }]}>{subtitle}</Label>{action && <Button onPress={action} icon={Plus} variant="secondary">添加音乐</Button>}</View>;
}
