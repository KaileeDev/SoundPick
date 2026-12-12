import React, { useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, View } from 'react-native';
import { ArrowUpDown, Check, LocateFixed, MoreHorizontal, Play, Trash2 } from 'lucide-react-native';
import { usePlayer } from '../../state/PlayerContext';
import { useTheme } from '../../state/ThemeContext';
import { Track } from '../../lib/model';
import { Button, Cover, Empty, Field, IconButton, Label, Sheet } from '../ui';
import { PlayButton } from './PlayerControls';
import { ReorderTrackRow } from '../ManagedTrackRow';

export function QueuePanel() {
  const p = usePlayer(), { colors, ui, largeText, effectiveFontScale } = useTheme();
  const [sorting, setSorting] = useState(false), [dragging, setDragging] = useState(false), [clear, setClear] = useState(false);
  const [menu, setMenu] = useState<Track | null>(null), [moving, setMoving] = useState<Track | null>(null), [position, setPosition] = useState(''), [error, setError] = useState('');
  const list = useRef<FlatList<Track>>(null);
  const { queue, current } = p;
  const currentIndex = useMemo(() => queue.findIndex(t => t.id === current.id), [queue, current.id]);
  // Allow a second line with accessibility fonts. The deterministic row height
  // lets FlatList jump beyond the measured window, even on the web.
  const lines = largeText ? 2 : 1;
  const rowHeight = Math.max(76, Math.ceil(42 * effectiveFontScale * lines) + 30);
  const locate = !sorting && queue.length > 6 && currentIndex >= 0;
  const jump = () => list.current?.scrollToIndex({ index: currentIndex, animated: false, viewPosition: .4 });
  return <View style={{ flex: 1, minHeight: 0, backgroundColor: colors.bg }}>
    <View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12, gap: 10 }}>
      <View style={[ui.row, { justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 }]}>
        <Label accessibilityRole="header" style={{ fontWeight: '600' }}>播放队列 · {p.queue.length} 首</Label>
        <View style={[ui.row, { flexWrap: 'wrap', gap: 2 }]}>
          {p.overlay === 'player' && !!p.queue.length && <PlayButton />}
          {locate && <IconButton icon={LocateFixed} label="定位当前歌曲" onPress={jump} />}
          {p.overlay === 'player' && !sorting ? <IconButton icon={ArrowUpDown} label="整理顺序" disabled={p.queue.length < 2} onPress={() => setSorting(true)} /> :
          <Button icon={ArrowUpDown} variant="ghost" disabled={p.queue.length < 2} onPress={() => setSorting(!sorting)}>{sorting ? '完成整理' : '整理顺序'}</Button>}
          <IconButton icon={Trash2} label="清空播放队列" disabled={!p.queue.length} onPress={() => setClear(true)} />
        </View>
      </View>
      {sorting && <Label style={ui.muted}>拖动手柄、用上下箭头，或点击序号移动。正在播放的歌曲保持不变。</Label>}
      {clear && <View style={{ padding: 14, borderRadius: 12, backgroundColor: colors.canvas, gap: 10 }}><Label>清空会暂停播放，歌曲仍保留在音乐库和歌单中。</Label><View style={[ui.row, { flexWrap: 'wrap', gap: 8 }]}><Button onPress={() => { p.clearQueue(); setClear(false); setSorting(false); }}>确认清空队列</Button><Button variant="ghost" onPress={() => setClear(false)}>保留队列</Button></View></View>}
      {moving && <View style={{ gap: 12, padding: 12, backgroundColor: colors.canvas, borderRadius: 12 }}><Label>{moving.title}</Label><Field label={`队列中的新位置（1–${p.queue.length}）`} value={position} onChangeText={setPosition} keyboardType="number-pad" maxLength={5} />{!!error && <Label accessibilityRole="alert" style={{ color: colors.red }}>{error}</Label>}<View style={[ui.row, { gap: 8, flexWrap: 'wrap' }]}><Button onPress={() => { const index = Number(position); if (!Number.isInteger(index) || index < 1 || index > p.queue.length) { setError('请输入有效的队列序号。'); return; } p.moveInQueue(moving.id, index - 1); setMoving(null); }}>移动到此位置</Button><Button variant="ghost" onPress={() => setMoving(null)}>取消移动</Button></View></View>}
    </View>
    <FlatList ref={list} testID="playback-queue" data={p.queue}
      getItemLayout={sorting ? undefined : (_, index) => ({ index, length: rowHeight, offset: rowHeight * index })}
      keyExtractor={track => track.id} scrollEnabled={!dragging} initialNumToRender={10} maxToRenderPerBatch={12} windowSize={5} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 16 }} keyboardShouldPersistTaps="handled"
      renderItem={({ item, index }) => sorting ? <ReorderTrackRow track={item} index={index} total={p.queue.length} onMove={to => p.moveInQueue(item.id, to)} onPosition={() => { setMoving(item); setPosition(String(index + 1)); setError(''); }} onDragging={setDragging} /> : <View testID={`queue-track-${item.id}`} style={[ui.row, { gap: 8, height: rowHeight, borderRadius: 12, paddingHorizontal: 8, backgroundColor: p.current.id === item.id ? colors.blueLight : 'transparent', borderBottomWidth: 1, borderBottomColor: colors.line }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={`播放队列中的 ${item.title}`} onPress={() => void p.playTrack(item)} style={({ pressed }) => [ui.row, ui.flex, { gap: 12, paddingVertical: 12, minHeight: 72, opacity: pressed ? .6 : 1 }]}><Cover track={item} size={44} /><View style={ui.flex}><Label numberOfLines={lines} style={{ color: p.current.id === item.id ? colors.blue : colors.ink, fontSize: 14, fontWeight: '600' }}>{item.title}</Label><Label numberOfLines={lines} style={ui.muted}>{item.artist}{p.current.id === item.id ? p.playing ? ' · 正在播放' : ' · 当前歌曲' : p.nextTrackId === item.id ? ' · 下一首' : ''}</Label></View></Pressable>
        <IconButton icon={MoreHorizontal} label={`队列操作 ${item.title}`} onPress={() => setMenu(item)} />
      </View>}
      ListEmptyComponent={<Empty title="队列是空的" subtitle="在歌曲的更多菜单里选择下一首播放，或加入播放队列。" />}
    />
    <Sheet visible={!!menu} title={menu?.title || '队列操作'} onClose={() => setMenu(null)}>
      {menu && <><Button icon={Play} onPress={() => { void p.playTrack(menu); setMenu(null); }}>播放这首</Button><Button variant="secondary" onPress={() => { p.addToQueue(menu, 'next'); setMenu(null); }}>下一首播放</Button><Button variant="ghost" icon={ArrowUpDown} onPress={() => { setMoving(menu); setPosition(String(p.queue.findIndex(t => t.id === menu.id) + 1)); setMenu(null); setError(''); }}>移动到指定位置</Button><Button variant="ghost" icon={Trash2} onPress={() => { p.removeFromQueue(menu.id); setMenu(null); }}>从播放队列移除</Button><Button variant="ghost" icon={Check} onPress={() => setMenu(null)}>完成</Button></>}
    </Sheet>
  </View>;
}
