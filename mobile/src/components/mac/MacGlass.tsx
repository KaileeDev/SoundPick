import React from 'react';
import { requireNativeViewManager } from 'expo-modules-core';
import { StyleSheet, View, type ViewProps } from 'react-native';
import { isMac } from '../../lib/desktop';

const Glass = isMac ? requireNativeViewManager<ViewProps & { radius: number }>('SoundPickMac') : View;

export function MacGlass({ radius = 18 }: { radius?: number }) {
  return <Glass radius={radius} pointerEvents="none" accessibilityElementsHidden style={StyleSheet.absoluteFill} />;
}
