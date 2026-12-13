import React, { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Check, Moon, Repeat2, TimerOff, X } from 'lucide-react-native';
import { usePlayer, usePlaybackClock } from '../../state/PlayerContext';
import { useForeground } from '../../state/useForeground';
import { useTheme } from '../../state/ThemeContext';
import { formatTime } from '../../lib/model';
import { validSegment } from '../../lib/listening';
import { Button, IconButton, Label, Sheet } from '../ui';
import Slider from '../PlatformSlider';

function useCountdown(enabled: boolean) {
  const visible = useForeground();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!enabled || !visible) return;
    const tick = () => setNow(Date.now());
    const initial = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => { clearTimeout(initial); clearInterval(timer); };
  }, [enabled, visible]);
  return now;
}

function SleepOptions({ close }: { close: () => void }) {
  const p = usePlayer(), { ui, colors } = useTheme();
  const now = useCountdown(p.sleep?.kind === 'time');
  return <>
    <Label style={ui.muted}>{p.sleep?.kind === 'time' ? '距暂停还有 ' + formatTime(Math.ceil((p.sleep.deadline - now) / 1000)) : p.segment ? '选择听完当前歌曲会退出片段复听。' : '按时暂停，或等最后一个音符落下。'}</Label>
    <View>{(['end', 15, 30, 60, 0] as const).map(n => {
      const selected = n === 'end' ? p.sleep?.kind === 'end' : p.sleep?.kind === 'time' && p.sleep.minutes === n;
      const label = n === 'end' ? '听完当前歌曲' : n ? n + ' 分钟后暂停' : '取消定时关闭';
      return <Pressable key={n} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }}
        onPress={() => { p.setSleep(n); close(); }} style={({ pressed }) => [ui.row, { minHeight: 54, gap: 12, opacity: pressed ? .6 : 1 }]}>
        {n === 0 ? <TimerOff color={colors.muted} size={19} /> : <Moon color={colors.ink} size={19} />}
        <Label style={ui.flex}>{label}</Label>{selected && <Check color={colors.ink} size={20} />}
      </Pressable>;
    })}</View>
  </>;
}
export function SleepButton({ tint }: { tint?: string }) {
  const [visible, setVisible] = useState(false);
  const p = usePlayer(), { colors } = useTheme();
  return <>
    <IconButton icon={Moon} label="定时关闭" selected={!!p.sleep} filled={!!p.sleep} color={tint ?? colors.ink} onPress={() => setVisible(true)} />
    <Sheet visible={visible} title="给音乐定个晚安" onClose={() => setVisible(false)}>
      <SleepOptions close={() => setVisible(false)} />
    </Sheet>
  </>;
}

function SegmentPicker({ close }: { close: () => void }) {
  const p = usePlayer(), { time, duration } = usePlaybackClock(), { ui, colors } = useTheme();
  const [start, setStart] = useState(() => p.segment?.start ?? Math.max(0, Math.min(Math.floor(time), duration - 1)));
  const [end, setEnd] = useState(() => p.segment?.end ?? Math.min(duration, start + 10));
  const valid = validSegment({ start, end }, duration);
  return <>
    <Label numberOfLines={2} style={ui.muted}>{p.current.title} · {formatTime(duration)}</Label>
    {([['A 起点', start, setStart], ['B 终点', end, setEnd]] as const).map(([title, value, setValue]) =>
      <View key={title}>
        <View style={[ui.row, { justifyContent: 'space-between' }]}>
          <Label style={{ fontWeight: '600', fontVariant: ['tabular-nums'] }}>{title}　{formatTime(value)}.{Math.floor(value * 10) % 10}</Label>
          <Pressable accessibilityRole="button" accessibilityLabel={title + '设为当前位置'} onPress={() => setValue(Math.round(time * 10) / 10)}
            style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? .5 : 1 })}><Label style={{ fontSize: 13 }}>用当前时间 {formatTime(time)}</Label></Pressable>
        </View>
        <Slider accessibilityLabel={title} minimumValue={0} maximumValue={Math.max(1, duration)} step={.1} value={value} onValueChange={setValue}
          minimumTrackTintColor={colors.ink} maximumTrackTintColor={colors.line} thumbTintColor={colors.ink} style={{ height: 36, width: '100%' }} />
      </View>)}
    <Label style={ui.muted}>{!valid ? '终点需晚于起点至少 1 秒，且不能超出歌曲。' : '长按带时间的歌词也能复听一句。切歌或跳到片段外会退出复听。'}{p.sleep?.kind === 'end' ? '开始复听会取消曲终暂停。' : ''}</Label>
    <Button icon={Repeat2} disabled={!valid || !p.ready} onPress={() => { p.repeatSegment({ start, end }); close(); }}>开始复听</Button>
    {p.segment && <Button variant="ghost" onPress={() => { p.stopSegment(); close(); }}>停止复听</Button>}
  </>;
}
export function SegmentButton({ tint }: { tint?: string }) {
  const p = usePlayer(), { colors } = useTheme(), [visible, setVisible] = useState(false);
  return <>
    <IconButton icon={Repeat2} label="片段复听" color={tint ?? colors.ink} selected={!!p.segment} onPress={() => setVisible(true)} />
    <Sheet title="片段复听" visible={visible} onClose={() => setVisible(false)}>
      <SegmentPicker key={p.current.id} close={() => setVisible(false)} />
    </Sheet>
  </>;
}

export function ListeningStatus({ tint }: { tint?: string }) {
  const p = usePlayer(), { ui, colors } = useTheme();
  const now = useCountdown(p.sleep?.kind === 'time');
  const text = p.segment ? '复听  ' + formatTime(p.segment.start) + ' – ' + formatTime(p.segment.end)
    : p.sleep?.kind === 'end' ? '曲终暂停' : p.sleep ? formatTime(Math.ceil((p.sleep.deadline - now) / 1000)) + ' 后暂停' : p.playOnce ? '播完这组暂停' : '';
  if (!text) return null;
  const Icon = p.segment ? Repeat2 : Moon;
  const ink = tint ?? colors.ink;
  return <Pressable accessibilityRole="button" accessibilityLabel={p.segment ? '退出复听' : p.sleep ? '取消定时关闭' : '取消播完这组暂停'}
    hitSlop={6} onPress={() => { if (p.segment) p.stopSegment(); else if (p.sleep) p.setSleep(0); else p.setMode('order'); }}
    style={({ pressed }) => [ui.row, { gap: 5, justifyContent: 'center', opacity: pressed ? .55 : 1 }]}>
    <Icon size={14} color={ink} /><Label numberOfLines={1} style={{ fontSize: 12, color: ink, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{text}</Label><X size={14} color={ink} />
  </Pressable>;
}
