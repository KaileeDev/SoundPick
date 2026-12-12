import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, useColorScheme, useWindowDimensions } from 'react-native';
import * as SystemUI from 'expo-system-ui';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { darkColors, decodeAppearance, DEFAULT_APPEARANCE, lightColors, resolvedTheme, TextSize, textScales, ThemeColors, ThemePreference } from '../lib/appearance';

import { PlayerPalette } from '../lib/player-palette';

const KEY = 'yinxinle.appearance.v1';
function makeUI(colors: ThemeColors) {
  return StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center' },
    title: { color: colors.ink, fontSize: 32, lineHeight: 44, fontWeight: '700', letterSpacing: -.6 },
    sectionTitle: { color: colors.ink, fontSize: 21, lineHeight: 31, fontWeight: '600', letterSpacing: -.3 },
    body: { color: colors.ink, fontSize: 15, lineHeight: 24 },
    muted: { color: colors.muted, fontSize: 13, lineHeight: 21 },
    flex: { flex: 1, minWidth: 0 },
    divider: { height: 1, backgroundColor: colors.line },
    input: { backgroundColor: colors.canvas, borderWidth: 1, borderColor: colors.line, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 13, color: colors.ink, fontSize: 15, minHeight: 48, ...Platform.select({ web: { outlineColor: colors.blue } }) },
  });
}
type ThemeValue = {
  lyricScale: number; showSecondLine: boolean; setLyricScale: (scale: number) => void; setShowSecondLine: (show: boolean) => void;
  colors: ThemeColors; ui: ReturnType<typeof makeUI>; dark: boolean; preference: ThemePreference; textSize: TextSize; textScale: number; effectiveFontScale: number; largeText: boolean; reduceMotion: boolean; ready: boolean; error: string; setPreference: (value: ThemePreference) => void; setTextSize: (value: TextSize) => void };
const ThemeContext = createContext<ThemeValue | null>(null);
const OriginalThemeContext = createContext<ThemeValue | null>(null);
export function AppearanceProvider({ children }: React.PropsWithChildren) {
  const system = useColorScheme(), { fontScale } = useWindowDimensions();
  const [preferences, setPreferences] = useState(DEFAULT_APPEARANCE), [ready, setReady] = useState(false), [error, setError] = useState(''), [reduceMotion, setReduceMotion] = useState(false);
  const live = useRef(DEFAULT_APPEARANCE), writes = useRef(Promise.resolve()), touched = useRef(false);
  useEffect(() => {
    let alive = true;
    void AsyncStorage.getItem(KEY).then(raw => { if (alive && !touched.current) { const value = decodeAppearance(raw); live.current = value; setPreferences(value); } }, () => { if (alive) setError('外观设置暂时无法读取，可以继续使用。'); }).finally(() => { if (alive) setReady(true); });
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (alive) setReduceMotion(value); });
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => { alive = false; listener.remove(); };
  }, []);
  const change = useCallback((patch: Partial<typeof DEFAULT_APPEARANCE>) => {
    touched.current = true; const next = { ...live.current, ...patch }; live.current = next; setPreferences(next);
    writes.current = writes.current.then(() => AsyncStorage.setItem(KEY, JSON.stringify(next))).then(() => setError('')).catch(() => setError('外观设置尚未保存，请检查设备空间。'));
  }, []);
  const mode = resolvedTheme(preferences.theme, system), colors = mode === 'dark' ? darkColors : lightColors;
  const textScale = textScales[preferences.textSize], effectiveFontScale = textScale * fontScale;
  useEffect(() => {
    if (Platform.OS !== 'web') { void SystemUI.setBackgroundColorAsync(darkColors.bg).catch(() => {}); return; }
    document.documentElement.dataset.theme = 'dark'; document.documentElement.style.colorScheme = 'dark';
    document.body.style.backgroundColor = darkColors.bg;
    document.documentElement.style.setProperty('--yxl-focus', darkColors.blue);
  }, []);
  const value = useMemo<ThemeValue>(() => ({
    lyricScale: preferences.lyricScale ?? 1, showSecondLine: !preferences.hideSecondLine,
    setLyricScale: scale => change({ lyricScale: scale }), setShowSecondLine: show => change({ hideSecondLine: !show }),
    colors, ui: makeUI(colors), dark: mode === 'dark', preference: preferences.theme, textSize: preferences.textSize, textScale, effectiveFontScale, largeText: effectiveFontScale > 1.35, reduceMotion, ready, error, setPreference: value => change({ theme: value }), setTextSize: value => change({ textSize: value }) }), [colors, mode, preferences, textScale, effectiveFontScale, reduceMotion, ready, error, change]);
  return <OriginalThemeContext.Provider value={value}><ThemeContext.Provider value={value}>{children}</ThemeContext.Provider></OriginalThemeContext.Provider>;
}
export function useTheme() { const value = useContext(ThemeContext); if (!value) throw new Error('Missing AppearanceProvider'); return value; }

/** All app surfaces share the reference theme, including modals outside navigation. */
export function MusicThemeProvider({ children }: React.PropsWithChildren) {
  const parent = useTheme();
  const value = useMemo(() => ({ ...parent, colors: darkColors, ui: makeUI(darkColors), dark: true }), [parent]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
/** Let the tabbed player's existing controls inherit the current album colors. */
export function PlayerThemeProvider({ palette, children }: React.PropsWithChildren<{ palette?: PlayerPalette }>) {
  const parent = useTheme(), appearance = usePlayerAppearance();
  const value = useMemo(() => {
    if (!palette) return parent;
    const colors = {
      ...appearance.colors, bg: palette.background, canvas: palette.edge, surface: palette.background,
      ink: palette.ink, muted: palette.muted, line: palette.glass, blueLight: palette.glass,
      blue: palette.ink, onBlue: palette.background, cover: palette.edge,
    };
    return { ...appearance, colors, ui: makeUI(colors) };
  }, [parent, appearance, palette]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
/** Cover-derived player colors retain the listener's existing light/dark preference. */
export function usePlayerAppearance() {
  const value = useContext(OriginalThemeContext);
  if (!value) throw new Error('Missing AppearanceProvider');
  return value;
}
