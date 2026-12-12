import React, { useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { createNavigatorFactory, TabRouter, useNavigationBuilder } from '@react-navigation/native';
import { withLayoutContext } from 'expo-router';

export type BottomTabBarProps = { state: { index: number; routes: { key: string; name: string; params?: object }[] }; emitter: { emit: (event: any) => any }; navigation: any; descriptors: any };
function LegacyNavigator({ children, screenOptions, tabBar, ...options }: any) {
  const { width } = useWindowDimensions();
  const { state, descriptors, navigation, NavigationContent } = useNavigationBuilder(TabRouter, { children, screenOptions, ...options });
  const current = state.routes[state.index].key;
  const [visited, setVisited] = useState<string[]>([current]);
  if (!visited.includes(current)) setVisited([...visited, current]);
  const bar = tabBar?.({ state, navigation, descriptors, emitter: navigation });
  return <NavigationContent><View style={{ flex: 1, flexDirection: width >= 768 ? 'row' : 'column' }}>
    {width >= 768 && bar}
    <View style={{ flex: 1 }}>{state.routes.map(route => (visited.includes(route.key) || route.key === current) && <View key={route.key} accessibilityElementsHidden={route.key !== current} importantForAccessibility={route.key === current ? 'auto' : 'no-hide-descendants'} style={{ flex: 1, display: route.key === current ? 'flex' : 'none' }}>{descriptors[route.key].render()}</View>)}</View>
    {width < 768 && bar}
  </View></NavigationContent>;
}
const Navigator = createNavigatorFactory(LegacyNavigator)().Navigator;
export const Tabs = withLayoutContext(Navigator);
