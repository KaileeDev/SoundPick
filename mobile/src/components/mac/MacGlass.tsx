import React from 'react';
import { requireNativeView } from 'expo';
import { StyleSheet, View, type ViewProps } from 'react-native';
import { isMac } from '../../lib/desktop';

const Glass = isMac ? requireNativeView<ViewProps & { radius: number }>('SoundPickMac') : View;

export function MacGlass({ radius = 18 }: { radius?: number }) {
  return <Glass radius={radius} pointerEvents="none" accessibilityElementsHidden style={StyleSheet.absoluteFill} />;
}
