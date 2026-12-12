export type ThemePreference = 'system' | 'light' | 'dark';
export type TextSize = 'system' | 'large' | 'larger';
export type AppearancePreferences = { version: 1; theme: ThemePreference; textSize: TextSize; lyricScale?: number; hideSecondLine?: boolean };
export const DEFAULT_APPEARANCE: AppearancePreferences = { version: 1, theme: 'light', textSize: 'system' };
export const textScales: Record<TextSize, number> = { system: 1, large: 1.2, larger: 1.45 };
// Legacy token names remain compatible; app chrome uses the reference's green accent.
export const lightColors = {
  bg: '#FFFFFF', canvas: '#FFFFFF', surface: '#FFFFFF', ink: '#000000', muted: '#555555', faint: '#858585', line: '#E7E7E7',
  blue: '#000000', blueLight: '#F4F4F4', onBlue: '#FFFFFF', green: '#333333', red: '#000000', redLight: '#F6F6F6',
  player: '#FFFFFF', overlay: 'rgba(0,0,0,.32)', cover: '#EEEEEE', toast: '#171717', onToast: '#FFFFFF',
};
export type ThemeColors = { [K in keyof typeof lightColors]: string };
export const darkColors: ThemeColors = {
  bg: '#111111', canvas: '#171717', surface: '#1C1C1C', ink: '#FFFFFF', muted: '#A7A7A7', faint: '#8B8B8B', line: '#303030',
  blue: '#1ED760', blueLight: '#282828', onBlue: '#111111', green: '#1ED760', red: '#F28B82', redLight: '#332222',
  player: '#111111', overlay: 'rgba(0,0,0,.65)', cover: '#282828', toast: '#282828', onToast: '#FFFFFF',
};
export function decodeAppearance(raw: string | null): AppearancePreferences {
  if (!raw || raw.length > 2048) return { ...DEFAULT_APPEARANCE };
  try {
    const value = JSON.parse(raw);
    if (value?.version !== 1) return { ...DEFAULT_APPEARANCE };
    return { version: 1,
      ...([.85, 1.15, 1.3].includes(value.lyricScale) ? { lyricScale: value.lyricScale as number } : {}),
      ...(value.hideSecondLine === true ? { hideSecondLine: true } : {}),
      theme: ['system', 'light', 'dark'].includes(value.theme) ? value.theme : DEFAULT_APPEARANCE.theme, textSize: ['system', 'large', 'larger'].includes(value.textSize) ? value.textSize : 'system' };
  } catch { return { ...DEFAULT_APPEARANCE }; }
}
export function resolvedTheme(preference: ThemePreference, system: string | null | undefined): 'light' | 'dark' { return preference === 'system' ? system === 'dark' ? 'dark' : 'light' : preference; }
