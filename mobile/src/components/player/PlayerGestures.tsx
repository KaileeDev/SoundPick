import React, { useMemo, useState } from 'react';
import { Animated, PanResponder, Platform, View } from 'react-native';
import { usePlayer } from '../../state/PlayerContext';
import { useTheme } from '../../state/ThemeContext';
import { NowPlayingCover } from './PlayerArtwork';

export function useVerticalSwipe(direction: 'up' | 'down', action: () => void) {
  return useMemo(() => {
    const sign = direction === 'up' ? -1 : 1;
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) => g.numberActiveTouches === 1 && sign * g.dy > Math.max(12, Math.abs(g.dx) * 1.5),
      onPanResponderRelease: (_, g) => {
        if (sign * g.dy > 44 && Math.abs(g.dy) > Math.abs(g.dx) * 1.25) action();
      },
    }).panHandlers;
  }, [action, direction]);
}

const coverShadow = Platform.OS === 'ios'
  ? { shadowColor: '#000', shadowOffset: { width: 0, height: 10 }, shadowOpacity: .16, shadowRadius: 13 }
  : { boxShadow: '0 10px 26px rgba(0,0,0,0.16)' };

export function SwipeArtwork({ cover, size }: { cover: string; size: number }) {
  const { current, next, previous } = usePlayer(), { reduceMotion } = useTheme();
  const [x] = useState(() => new Animated.Value(0));
  const gestures = useMemo(() => {
    const reset = () => {
      if (reduceMotion) x.setValue(0);
      else Animated.spring(x, { toValue: 0, stiffness: 235, damping: 25, mass: 1, useNativeDriver: Platform.OS !== 'web' }).start();
    };
    return PanResponder.create({
      // Keep the hit area stationary while the inner artwork follows the finger.
      // The native scroll view may otherwise consume the first move entirely.
      onStartShouldSetPanResponder: (_, g) => Platform.OS !== 'web' && g.numberActiveTouches === 1,
      onMoveShouldSetPanResponderCapture: (_, g) => g.numberActiveTouches === 1 && Math.abs(g.dx) > Math.max(10, Math.abs(g.dy) * 1.4),
      onPanResponderTerminationRequest: (_, g) => Math.abs(g.dy) >= Math.abs(g.dx),
      onPanResponderGrant: () => x.stopAnimation(),
      onPanResponderMove: (_, g) => { if (!reduceMotion) x.setValue(Math.max(-64, Math.min(64, g.dx * .36))); },
      onPanResponderRelease: (_, g) => {
        reset();
        if (Math.abs(g.dx) >= Math.min(70, size * .26) && Math.abs(g.dx) > Math.abs(g.dy) * 1.25) {
          if (g.dx < 0) next(); else previous();
        }
      },
      onPanResponderTerminate: reset,
    }).panHandlers;
  }, [next, previous, reduceMotion, size, x]);
  return <View testID="swipe-artwork" {...gestures} collapsable={false} accessible accessibilityRole="image"
    accessibilityLabel={current.title + ' 封面'} style={{ width: size, height: size, flexShrink: 0 }}>
    <Animated.View pointerEvents="none" style={{ ...coverShadow, transform: [{ translateX: x }], width: size, height: size, borderRadius: 14 }}>
      <NowPlayingCover cover={cover} size={size} />
    </Animated.View>
  </View>;
}
