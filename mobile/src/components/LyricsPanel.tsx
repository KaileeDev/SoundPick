import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { FileText, RotateCcw, SlidersHorizontal, Upload } from 'lucide-react-native';
import { Track, formatTime } from '../lib/model';
import { LyricLine, LyricWord, lyricLineAt, lyricSeekTime } from '../lib/lyrics';
import { useForeground } from '../state/useForeground';
import { usePlayer } from '../state/PlayerContext';
import { validSegment } from '../lib/listening';
import { useVisibleLyrics } from '../state/PlaybackLyrics';
import { useTheme } from '../state/ThemeContext';
import { Button, IconButton, Label, Sheet } from './ui';

function TimedWords({ words, offset, ink, muted }: { words: LyricWord[]; offset: number; ink: string; muted: string }) {
  const { playing, readPosition } = usePlayer();
  const visible = useForeground();
  const [index, setIndex] = useState(-1);
  useEffect(() => {
    if (!visible) return;
    const sample = () => setIndex(lyricLineAt(words, readPosition(), offset));
    sample();
    if (!playing) return;
    // Only this one line subscribes to word timing, never the whole list.
    const timer = setInterval(sample, 80);
    return () => clearInterval(timer);
  }, [words, offset, playing, readPosition, visible]);
  return <>{words.map((cue, i) => <Text key={i} testID={i === index ? 'active-word' : undefined}
    style={{ color: i <= index ? ink : muted, textDecorationLine: i === index ? 'underline' : 'none' }}>{cue.text}</Text>)}</>;
}

/** Give the panel a bounded height; its lyrics scroll independently of the playback controls. */
export function LyricsPanel({ track, time, duration, onSeek, immersive = false, presentation }: { track: Track; time: number; duration: number; onSeek: (seconds: number) => void; immersive?: boolean; presentation?: { ink: string; muted: string; fontSize: number } }) {
  const { repeatSegment, stopSegment, segment } = usePlayer();
  const { colors, ui, textScale, reduceMotion, largeText, lyricScale, setLyricScale, showSecondLine, setShowSecondLine } = useTheme(), { height, width } = useWindowDimensions();
  const lyricInk = immersive && presentation ? presentation.ink : colors.ink;
  const lyricFontSize = (immersive ? presentation?.fontSize ?? 36 : 20) * lyricScale;
  const lyricLineHeight = Math.round(lyricFontSize * (immersive ? 1.44 : 1.55));
  const viewPosition = immersive ? .36 : .42;
  const compact = width < 600 || height < 500 || largeText;
  const { current, message, changeOffset, importLocal, reload } = useVisibleLyrics();
  const document = current?.document;
  const [following, setFollowing] = useState(true), [settings, setSettings] = useState(false);
  const mounted = useRef(true), list = useRef<FlatList<LyricLine>>(null);
  const scrollRetry = useRef<ReturnType<typeof setTimeout> | null>(null), scrollAttempts = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (scrollRetry.current) clearTimeout(scrollRetry.current);
    };
  }, []);
  const visible = useForeground();
  const activeIndex = document?.parsed.synced ? lyricLineAt(document.parsed.lines, time, current?.offset) : -1;
  useEffect(() => {
    if (!visible || !following || !document?.parsed.synced) return;
    scrollAttempts.current = 0;
    const frame = requestAnimationFrame(() => {
      if (activeIndex >= 0) list.current?.scrollToIndex({ index: activeIndex, viewPosition, animated: !reduceMotion });
      else list.current?.scrollToOffset({ offset: 0, animated: false });
    });
    return () => { cancelAnimationFrame(frame); if (scrollRetry.current) clearTimeout(scrollRetry.current); };
  }, [visible, document, activeIndex, following, reduceMotion, width, height, immersive, viewPosition, lyricScale, showSecondLine, textScale]);
  // Mouse wheels and keyboard scrolls have no native onScrollBeginDrag callback on web.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node = list.current?.getNativeScrollRef() as unknown as HTMLElement | null;
    if (!node?.addEventListener) return;
    const wheel = () => setFollowing(false), keyboard = (event: KeyboardEvent) => { if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) setFollowing(false); };
    node.addEventListener('wheel', wheel, { passive: true }); node.addEventListener('keydown', keyboard);
    return () => { node.removeEventListener('wheel', wheel); node.removeEventListener('keydown', keyboard); };
  }, [track.id]);
  const importLyrics = async () => {
    if (await importLocal() && mounted.current) {
      setFollowing(true);
      setSettings(false);
    }
  };
  const reloadLyrics = async (clearLocal = false) => {
    if (await reload(clearLocal) && mounted.current) {
      setFollowing(true);
      setSettings(false);
    }
  };
  const lines = document?.parsed.lines ?? [];
  const offset = current?.offset ?? 0, synced = document?.parsed.synced === true;
  const partAt = (index: number) => {
    if (!lines[index]) return null;
    const start = lyricSeekTime(lines[index], offset, duration);
    const end = lines[index + 1] ? lyricSeekTime(lines[index + 1], offset, duration) : duration;
    return validSegment({ start, end }, duration) ? { start, end } : null;
  };
  const repeatLine = (index: number) => {
    const part = partAt(index);
    if (!part) return;
    if (segment?.start === part.start && segment.end === part.end) stopSegment();
    else repeatSegment(part);
    setFollowing(true);
  };
  const plain = !!document && !synced;
  const empty = !current || current.phase === 'loading' ? <View style={{ gap: 14, alignItems: 'center', padding: 28 }}><ActivityIndicator color={colors.blue} /><Label style={ui.muted}>正在读取歌词…</Label></View> : current.phase === 'error' ? <View style={{ alignItems: 'center', gap: 16, paddingVertical: 28 }}><FileText size={32} color={colors.faint} /><Text accessibilityRole="alert" style={{ color: colors.muted, fontSize: 14 * textScale, lineHeight: 23 * textScale, textAlign: 'center' }}>{current.error}</Text><Button variant="secondary" icon={RotateCcw} onPress={() => void reloadLyrics()}>重试歌词</Button></View> : plain ? <View style={{ gap: 18, paddingVertical: 20 }}><Label style={[ui.muted, { textAlign: 'center' }]}>纯文本歌词，没有时间轴；可阅读，无法跟随或点击跳转。</Label><Text selectable style={{ color: colors.ink, fontSize: 18 * textScale, lineHeight: 31 * textScale, textAlign: 'center' }}>{document.parsed.plainText}</Text></View> : null;
  const controls = <View style={[ui.row, { gap: 4, flexWrap: 'wrap' }]}>{compact || immersive ? <><IconButton icon={Upload} color={immersive ? lyricInk : undefined} label="导入 LRC" onPress={() => void importLyrics()} /><IconButton icon={SlidersHorizontal} color={immersive ? lyricInk : undefined} label="歌词设置" onPress={() => setSettings(true)} /></> : <><Button variant="ghost" icon={Upload} onPress={() => void importLyrics()}>导入 LRC</Button><Button variant="ghost" icon={SlidersHorizontal} onPress={() => setSettings(true)}>歌词设置</Button></>}</View>;
  const provenance = compact && document?.origin === 'demo' ? '原创器乐提示' : document ? `${document.source}${current?.cached ? ' · 本机缓存' : ''}` : '歌词独立加载，不影响播放';
  return <View testID="lyrics-panel" style={{ flex: 1, minHeight: 0, gap: immersive ? 0 : 10, padding: immersive ? 0 : 12 }}>
    {!immersive && <View style={[ui.row, { justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }]}><View style={{ flex: 1, gap: 4 }}>{!compact && <Text accessibilityRole="header" style={{ color: colors.ink, fontSize: 18 * textScale, fontWeight: '600' }}>{document?.origin === 'demo' ? '原创试听字幕' : '歌词'}</Text>}<Label numberOfLines={compact ? 1 : undefined} style={{ fontSize: 12, lineHeight: 19, color: colors.muted }}>{provenance}</Label></View>{controls}</View>}
    <FlatList ref={list} testID="lyrics-lines" showsVerticalScrollIndicator={!immersive} data={lines} keyExtractor={(_item, index) => `${track.id}:${index}`} style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ paddingVertical: synced ? immersive ? 52 : 48 : 0, paddingHorizontal: immersive ? 0 : 8, flexGrow: lines.length ? undefined : 1 }} initialNumToRender={12} maxToRenderPerBatch={12} windowSize={7} ListHeaderComponent={<View style={{ gap: 10 }}>{!!message && <Text accessibilityRole="alert" style={{ color: colors.red, fontSize: 13 * textScale, lineHeight: 21 * textScale }}>{message}</Text>}{!!current?.storageError && <Text accessibilityRole="alert" style={{ color: colors.red, fontSize: 13 * textScale, lineHeight: 21 * textScale }}>{current.storageError}</Text>}{!!document?.parsed.warnings.length && <Label style={[ui.muted, { fontSize: 12 }]}>{document.parsed.warnings.join(' ')}</Label>}</View>} ListEmptyComponent={empty ?? undefined} keyboardShouldPersistTaps="handled" onScrollBeginDrag={() => setFollowing(false)}
      onScrollToIndexFailed={failure => {
        if (!following || scrollAttempts.current >= 6) return;
        scrollAttempts.current++;
        list.current?.scrollToOffset({ offset: Math.max(0, failure.averageItemLength * failure.index - 80), animated: false });
        scrollRetry.current = setTimeout(() => { if (mounted.current) list.current?.scrollToIndex({ index: failure.index, viewPosition, animated: false }); }, 100);
      }}
      renderItem={({ item, index }) => {
        const active = index === activeIndex;
        const [main, ...extra] = item.text.split('\n');
        const words = active && item.words && !reduceMotion;
        const color = immersive ? lyricInk : active ? colors.blue : colors.muted;
        return <Pressable testID={'lyric-line-' + index} accessibilityRole="button"
          accessibilityLabel={(active ? '当前歌词，' : '') + '跳转歌词 ' + formatTime(lyricSeekTime(item, offset, duration)) + ' ' + ((showSecondLine ? item.text : main) || '间奏')}
          accessibilityHint={partAt(index) ? '长按复听这一句' : undefined} accessibilityState={{ selected: active }}
          onLongPress={partAt(index) ? () => repeatLine(index) : undefined}
          onPress={() => { onSeek(lyricSeekTime(item, offset, duration)); setFollowing(true); }}
          style={({ pressed }) => ({ minHeight: immersive ? lyricLineHeight + 16 : 56, justifyContent: 'center',
            paddingVertical: immersive ? 8 : 13, paddingHorizontal: immersive ? 0 : 8,
            opacity: (pressed ? .6 : 1) * (immersive && !active ? following ? Math.max(.24, .68 - Math.abs(index - activeIndex) * .1) : .7 : 1) })}>
          <Text style={{ color, fontSize: lyricFontSize * textScale, lineHeight: lyricLineHeight * textScale,
            fontWeight: immersive || active ? '700' : '400', textAlign: immersive ? 'left' : 'center' }}>
            {words ? <TimedWords words={item.words!} offset={offset} ink={color} muted={presentation?.muted ?? colors.muted} /> : main || '♪'}
          </Text>
          {showSecondLine && !!extra.length && <Text style={{ color, fontSize: lyricFontSize * textScale * .76,
            lineHeight: lyricLineHeight * textScale * .82, textAlign: immersive ? 'left' : 'center', marginTop: 3 }}>{extra.join('\n')}</Text>}
        </Pressable>;
      }} />
    {immersive && <View style={[ui.row, { justifyContent: 'space-between', gap: 8 }]}><View style={{ flex: 1, gap: 2 }}><Label numberOfLines={1} style={{ fontSize: 10, color: presentation?.muted ?? colors.muted }}>{provenance}</Label>{!!offset && <Label style={{ fontSize: 11, color: presentation?.muted ?? colors.muted }}>{`${offset > 0 ? '延后' : '提前'} ${Math.abs(offset).toFixed(1)} 秒`}</Label>}{synced && !following && <Button variant="ghost" onPress={() => setFollowing(true)}>继续跟随</Button>}</View>{controls}</View>}
    {synced && !immersive && <View style={[ui.row, { justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }]}><Label style={{ fontSize: 12, color: colors.muted }}>{offset ? `${offset > 0 ? '延后' : '提前'} ${Math.abs(offset).toFixed(1)} 秒` : '轻点跳转，长按复听一句'}</Label>{!following && <Button variant="secondary" onPress={() => setFollowing(true)}>继续跟随</Button>}</View>}
    <Sheet visible={settings} title="歌词设置" onClose={() => setSettings(false)}>
      <View style={{ gap: 8 }}>
        <Label style={{ fontWeight: '600' }}>歌词字号</Label>
        <View style={[ui.row, { gap: 6, flexWrap: 'wrap' }]}>{[.85, 1, 1.15, 1.3].map(scale =>
          <Pressable key={scale} accessibilityRole="radio" accessibilityState={{ checked: lyricScale === scale }} aria-checked={lyricScale === scale}
            accessibilityLabel={'歌词字号 ' + Math.round(scale * 100) + '%'} onPress={() => setLyricScale(scale)}
            style={{ minWidth: 58, flex: 1, minHeight: 48, justifyContent: 'center', alignItems: 'center', backgroundColor: lyricScale === scale ? colors.blueLight : 'transparent', borderRadius: 12 }}>
            <Label style={{ fontSize: 14, fontWeight: lyricScale === scale ? '700' : '400' }}>{Math.round(scale * 100)}%</Label>
          </Pressable>)}</View>
        <Button variant="secondary" onPress={() => setShowSecondLine(!showSecondLine)}>{showSecondLine ? '隐藏同时间的译文与副行' : '显示同时间的译文与副行'}</Button>
        {synced && <Button disabled={!partAt(activeIndex)} onPress={() => { repeatLine(activeIndex); setSettings(false); }}>{segment && segment.start === partAt(activeIndex)?.start ? '停止复听' : '复听当前行'}</Button>}
      </View>
      <Label style={ui.muted}>本地歌词与偏移只保存在此设备，不随歌单同步。</Label>
      <View style={{ gap: 12 }}><Label style={{ fontWeight: '600' }}>同步偏移：{offset > 0 ? '+' : ''}{offset.toFixed(1)} 秒</Label><Label style={ui.muted}>负值让歌词提前，正值让歌词延后，最多调整 30 秒。LRC 文件自带 offset 会另行应用。</Label><View style={[ui.row, { gap: 8, flexWrap: 'wrap' }]}><Button variant="secondary" disabled={!synced || offset <= -30} onPress={() => changeOffset(-.5)}>提前 0.5 秒</Button><Button variant="secondary" disabled={!synced || offset >= 30} onPress={() => changeOffset(.5)}>延后 0.5 秒</Button><Button variant="ghost" disabled={!synced || !offset} onPress={() => changeOffset('reset')}>重置偏移</Button></View></View>
      {current?.localName && <Label style={ui.muted}>已导入：{current.localName}</Label>}
      <Button variant="secondary" icon={Upload} onPress={() => void importLyrics()}>导入本地 LRC</Button>
      {document?.origin === 'local' ? <Button variant="ghost" icon={RotateCcw} onPress={() => void reloadLyrics(true)}>移除本地歌词，恢复自动获取</Button> : <Button variant="ghost" icon={RotateCcw} onPress={() => void reloadLyrics()}>{track.source === 'demo' ? '恢复原创试听字幕' : '清除缓存并重新获取'}</Button>}
    </Sheet>
  </View>;
}
