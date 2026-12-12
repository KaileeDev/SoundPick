import { Platform, useWindowDimensions } from 'react-native';

export const isMac = Platform.OS === 'ios' && Platform.isMacCatalyst;

export function macSidebarWidth(windowWidth: number) {
  return windowWidth < 960 ? 184 : 218;
}

export function usePageDimensions() {
  const window = useWindowDimensions();
  return isMac ? { ...window, width: window.width - macSidebarWidth(window.width) } : window;
}
