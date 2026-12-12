import { useTheme } from '../state/ThemeContext';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { Animated, PanResponder, Pressable, View } from 'react-native';
import { ArrowDown, ArrowUp, Check, GripVertical } from 'lucide-react-native';
import { Track } from '../lib/model';
import { Cover, IconButton, Label } from './ui';

export function ManagedTrackRow({ track, selected, onSelect }: { track: Track; selected: boolean; onSelect: () => void }) {
  const { colors, ui, largeText } = useTheme();
  return <Pressable accessibilityRole="checkbox" accessibilityLabel={`选择 ${track.title}`} aria-checked={selected} accessibilityState={{ checked: selected }} onPress={onSelect} style={({ pressed }) => [ui.row, { gap: 12, minHeight: 76, paddingHorizontal: 4, borderRadius: 12, backgroundColor: selected ? colors.blueLight : pressed ? colors.canvas : colors.bg }]}>
    <View style={{ width: 24, height: 24, borderRadius: 6, borderWidth: 1, borderColor: colors.blue, backgroundColor: selected ? colors.blue : colors.bg }}>{selected && <Check size={22} color={colors.onBlue} />}</View>
    <Cover track={track} size={44} /><View style={ui.flex}><Label numberOfLines={largeText ? undefined : 1} style={{ fontSize: 14, fontWeight: '600' }}>{track.title}</Label><Label numberOfLines={largeText ? undefined : 1} style={ui.muted}>{track.artist}</Label></View>
  </Pressable>;
}

export function ReorderTrackRow({ track, index, total, onMove, onPosition, onDragging }: { track: Track; index: number; total: number; onMove: (index: number) => void; onPosition: () => void; onDragging: (dragging: boolean) => void }) {
  const { colors, ui, largeText } = useTheme();
  const [dy] = useState(() => new Animated.Value(0)), [dragging, setDragging] = useState(false);
  const height = useRef(76), dragDY = useRef(0);
  const live = useRef({ index, total, onMove, onDragging });
  useLayoutEffect(() => { live.current = { index, total, onMove, onDragging }; });
  // A synchronised removal can unmount a row before the responder receives its release.
  useLayoutEffect(() => {
    if (dragging) return () => onDragging(false);
  }, [dragging, onDragging]);
  // eslint-disable-next-line react-hooks/refs -- PanResponder stores event callbacks; it does not invoke them while constructing the responder.
  const [responder] = useState(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => { dragDY.current = 0; setDragging(true); live.current.onDragging(true); },
    onPanResponderMove: (_event, gesture) => { dragDY.current = gesture.dy; dy.setValue(gesture.dy); },
    onPanResponderRelease: () => {
      const s = live.current, target = Math.max(0, Math.min(s.total - 1, s.index + Math.round(dragDY.current / height.current)));
      dy.setValue(0); setDragging(false); s.onDragging(false); if (target !== s.index) s.onMove(target);
    },
    onPanResponderTerminate: () => { dy.setValue(0); setDragging(false); live.current.onDragging(false); },
    onPanResponderTerminationRequest: () => false,
  }));
  return <Animated.View testID={`reorder-row-${track.id}`} onLayout={e => { height.current = e.nativeEvent.layout.height || 76; }} style={[ui.row, { minHeight: 76, borderRadius: 12, backgroundColor: dragging ? colors.blueLight : colors.bg, zIndex: dragging ? 2 : 0, transform: [{ translateY: dy }] }]}>
    <View {...responder.panHandlers} testID={`drag-handle-${track.id}`} accessible accessibilityRole="adjustable" accessibilityLabel={`拖动排序 ${track.title}`} accessibilityHint="可用右侧上移、下移按钮或点击序号移动到指定位置" accessibilityActions={[{ name: 'increment', label: '下移' }, { name: 'decrement', label: '上移' }]} onAccessibilityAction={e => onMove(index + (e.nativeEvent.actionName === 'increment' ? 1 : -1))} style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}><GripVertical size={20} color={colors.muted} /></View>
    <View style={ui.flex}><Label numberOfLines={largeText ? undefined : 1} style={{ fontSize: 14, fontWeight: '600' }}>{track.title}</Label><Label numberOfLines={largeText ? undefined : 1} style={ui.muted}>{track.artist}</Label></View>
    <Pressable accessibilityRole="button" accessibilityLabel={`移动 ${track.title} 到指定位置`} onPress={onPosition} style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}><Label style={{ color: colors.blue, fontSize: 13 }}>{index + 1}</Label></Pressable>
    <IconButton icon={ArrowUp} label={`上移 ${track.title}`} size={18} disabled={!index} onPress={() => onMove(index - 1)} />
    <IconButton icon={ArrowDown} label={`下移 ${track.title}`} size={18} disabled={index === total - 1} onPress={() => onMove(index + 1)} />
  </Animated.View>;
}
