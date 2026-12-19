import React from 'react';
import { Modal, Platform, Pressable, ScrollView, useWindowDimensions, View, type ViewProps } from 'react-native';
import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core';
import { ChevronDown, Disc3, X } from 'lucide-react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { usePlayer, usePlaybackClock } from '../../state/PlayerContext';
import { PlayerThemeProvider, useTheme } from '../../state/ThemeContext';
import { IconButton, Label } from '../ui';
import { SwipeArtwork, useVerticalSwipe } from './PlayerGestures';
import { LyricsPanel } from '../LyricsPanel';
import { ExtraControls, PlaybackButtons, PlaybackFeedback, PlayButton, SeekBar } from './PlayerControls';
import { PlaybackMetadata } from './PlaybackMetadata';
import { QueuePanel } from './QueuePanel';
import { PlayerArtwork, PlayerBackdrop, usePlayerPalette } from './PlayerArtwork';
import { PlayerPalette } from '../../lib/player-palette';
import { PlayerAlbums } from './PlayerAlbums';
import { useTrackCover } from '../useTrackCover';
import { isMac } from '../../lib/desktop';

// Older native builds and the iOS 14 adapter do not register this view.
const AirPlayButton = Platform.OS === 'ios' && !Platform.isMacCatalyst && requireOptionalNativeModule('SoundPickAirPlay')
  ? requireNativeViewManager<ViewProps & { iconColor: string }>('SoundPickAirPlay')
  : null;

function LiveLyrics({ immersive = false, palette, fontSize }: { immersive?: boolean; palette?: PlayerPalette; fontSize?: number }) {
  const p = usePlayer(), clock = usePlaybackClock();
  return <LyricsPanel key={p.current.id} track={p.current} time={clock.time} duration={clock.duration} onSeek={p.seek} immersive={immersive} presentation={palette ? { ink: palette.ink, muted: palette.muted, fontSize: fontSize ?? 36 } : undefined} />;
}
function CoverContent({ cover, compact, width, height }: { cover: string; compact: boolean; width: number; height: number }) {
  const p = usePlayer(), { colors, ui, effectiveFontScale } = useTheme();
  const small = height < 680, padding = small ? 16 : 26;
  // Measure the actual slot after safe areas, dynamic type and controls.
  const [slot, setSlot] = React.useState(0);
  const available = slot || height - 236;
  const size = compact ? Math.max(96, Math.min(available - 24, width * .32, 280))
    : Math.max(112, Math.min(width - padding * 2, available - (small ? 142 : 176) * Math.min(effectiveFontScale, 1.25), 446));
  return <ScrollView style={{ flex: 1 }} onLayout={e => setSlot(e.nativeEvent.layout.height)}
    showsVerticalScrollIndicator={false}
    contentContainerStyle={{ flexGrow: 1, paddingHorizontal: padding, paddingVertical: small ? 8 : 16, gap: compact ? 28 : small ? 10 : 22,
      width: '100%', maxWidth: compact ? 820 : 500, alignSelf: 'center', alignItems: 'center',
      flexDirection: compact ? 'row' : 'column', justifyContent: 'center' }}>
    <SwipeArtwork cover={cover} size={size} round={!isMac && height > width} />
    <View style={{ width: compact ? undefined : '100%', flex: compact ? 1 : undefined, minWidth: 0, gap: small ? 2 : 10 }}>
      <View style={[ui.row, { gap: 6 }]}>
        <View style={ui.flex}>
          <Label accessibilityRole="header" numberOfLines={2} style={{ fontSize: small ? 22 : 28, lineHeight: small ? 28 : 36, fontWeight: '700', letterSpacing: -.5 }}>{p.current.title}</Label>
          <Label numberOfLines={1} style={{ fontSize: small ? 13 : 15, color: colors.muted, marginTop: 4 }}>{[p.current.artist, p.current.album].filter(Boolean).join(' · ')}</Label>
        </View>
        <ExtraControls only={['favorite']} />
      </View>
      <View style={[ui.row, { justifyContent: 'space-between', gap: 4, flexWrap: 'wrap' }]}>
        <PlaybackMetadata compact tint={colors.ink} />
        <ExtraControls only={['add', 'segment', 'sleep', 'offline']} />
      </View>
    </View>
  </ScrollView>;
}
function PlayerTabs() {
  const { playerTab, setPlayerTab } = usePlayer(), { colors, ui } = useTheme();
  return <View accessibilityRole="tablist" style={[ui.row, ui.flex, { maxWidth: 304 }]}>
    {([{ id: 'cover', title: '封面' }, { id: 'lyrics', title: '歌词' }, { id: 'queue', title: '队列' }] as const).map(item => {
      const active = playerTab === item.id;
      return <Pressable key={item.id} accessibilityRole="tab" accessibilityLabel={'播放器' + item.title}
        aria-selected={active} accessibilityState={{ selected: active }} onPress={() => setPlayerTab(item.id)}
        style={({ pressed }) => ({ flex: 1, minHeight: 48, paddingVertical: 6, alignItems: 'center', justifyContent: 'center', opacity: pressed ? .55 : 1 })}>
        <Label style={{ color: active ? colors.ink : colors.muted, fontSize: 14, fontWeight: active ? '700' : '500' }}>{item.title}</Label>
        <View style={{ position: 'absolute', bottom: 3, width: 18, height: 3, borderRadius: 2, backgroundColor: active ? colors.ink : 'transparent' }} />
      </Pressable>;
    })}
  </View>;
}
export function PlayerOverlay() {
  const p = usePlayer(), { largeText } = useTheme(), { width, height } = useWindowDimensions();
  const tablet = Math.min(width, height) >= 600;
  const wide = tablet && width >= 820 && !largeText;
  const albumColors = p.overlay === 'player' && (wide || p.playerTab !== 'queue');
  const cover = useTrackCover(p.current, p.overlay === 'player');
  const palette = usePlayerPalette(cover, albumColors, !tablet);
  return <PlayerThemeProvider palette={albumColors && !wide ? palette : undefined}>
    <PlayerOverlayContent cover={cover} width={width} height={height} wide={wide} palette={palette} albumColors={albumColors} />
  </PlayerThemeProvider>;
}
function PlayerOverlayContent({ cover, width, height, wide, palette, albumColors }: {
  cover: string; width: number; height: number; wide: boolean; palette: PlayerPalette; albumColors: boolean;
}) {
  const p = usePlayer(), { colors, ui, largeText, reduceMotion, effectiveFontScale } = useTheme();
  const tab = p.playerTab;
  const swipe = useVerticalSwipe('down', p.closeOverlay);
  const lowLandscape = width >= 540 && height < 500;
  const scale = Math.max(.78, Math.min(width / 1112, height / 700, 1.5));
  if (!p.overlay) return null;
  if (p.overlay === 'albums') return <Modal supportedOrientations={['portrait', 'portrait-upside-down', 'landscape', 'landscape-left', 'landscape-right']} visible animationType={reduceMotion ? 'none' : 'fade'} onRequestClose={p.openPlayer}><SafeAreaProvider><SafeAreaView testID="full-player" style={{ flex: 1, backgroundColor: '#2B2924' }}><PlayerAlbums /></SafeAreaView></SafeAreaProvider></Modal>;
  const queueOnly = p.overlay === 'queue';
  const portraitDisc = !isMac && height > width;
  return <Modal supportedOrientations={['portrait', 'portrait-upside-down', 'landscape', 'landscape-left', 'landscape-right']} visible animationType={reduceMotion ? 'none' : 'fade'} onRequestClose={p.closeOverlay}><SafeAreaProvider><SafeAreaView testID="full-player" style={{ flex: 1, backgroundColor: albumColors ? palette.background : colors.bg }}>
    {albumColors && <PlayerBackdrop palette={palette} />}
    {wide && !queueOnly && !portraitDisc && <View pointerEvents="none" style={{ position: 'absolute', left: -width * .018, top: height * .06 }}><PlayerArtwork cover={cover} title={p.current.title} size={Math.min(width * .57, height * 1.02)} height={Math.min(width * .57, height * .75)} /></View>}
    <View testID="player-heading" {...swipe} style={[ui.row, { paddingHorizontal: width < 600 ? 8 : 20, paddingTop: wide && !queueOnly ? height * .025 : lowLandscape ? 2 : 8,
      paddingBottom: wide && !queueOnly ? 0 : 4, justifyContent: 'space-between', gap: width < 360 ? 2 : 8 }]}>
      <IconButton icon={ChevronDown} label="收起播放器" color={wide && !queueOnly ? palette.ink : colors.ink} onPress={p.closeOverlay} style={wide && !queueOnly ? { backgroundColor: palette.glass } : undefined} />
      {!queueOnly && !wide ? <PlayerTabs /> : <View style={ui.flex}>
        {queueOnly && <Label numberOfLines={1} style={{ fontSize: 14, fontWeight: '600' }}>播放队列</Label>}
        <PlaybackFeedback compact tint={!queueOnly ? palette.ink : undefined} fallback={!largeText && queueOnly ? p.queue.length + ' 首音乐' : undefined} />
      </View>}
      {wide && !queueOnly && <ExtraControls tint={palette.ink} only={['favorite']} />}
      {queueOnly && <><IconButton icon={Disc3} label="歌曲封面浏览" onPress={p.openAlbums} /><PlayButton /></>}
      {AirPlayButton && !queueOnly
        ? <AirPlayButton testID="player-airplay" iconColor={wide ? palette.ink : colors.ink}
            style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: wide ? palette.glass : 'transparent' }} />
        : <IconButton icon={X} label="关闭播放器" color={wide && !queueOnly ? palette.ink : colors.ink} onPress={p.closeOverlay} style={wide && !queueOnly ? { backgroundColor: palette.glass } : undefined} />}
    </View>
    {queueOnly ? <QueuePanel /> : wide ? <>
      <View testID="player-split-layout" style={{ flex: 1, minHeight: 0, flexDirection: 'row', width: '100%', paddingTop: height * .025 }}>
        <View style={{ width: '50%', alignItems: 'center', justifyContent: 'center' }}>
          {portraitDisc && <SwipeArtwork cover={cover} size={width * .44} round />}
        </View>
        <View style={{ flex: 1, minWidth: 0, minHeight: 0, paddingRight: width * .067, gap: 12 }}>
          <View style={{ gap: 3 }}><Label accessibilityRole="header" numberOfLines={2} style={{ color: palette.ink, fontSize: 36 * scale, fontWeight: '700', lineHeight: 48 * scale }}>{p.current.title}</Label><View style={[ui.row, { gap: 12, flexWrap: 'wrap' }]}><Label numberOfLines={1} style={{ fontSize: 24 * scale, color: palette.ink, maxWidth: '50%' }}>{p.current.artist}</Label><PlaybackMetadata compact tint={palette.ink} /></View></View>
          <LiveLyrics immersive palette={palette} fontSize={36 * scale} />
        </View>
      </View>
      <View testID="player-bottom-controls" style={{ paddingHorizontal: width * .067, paddingTop: 4, paddingBottom: height * .035, gap: 10 }}><SeekBar timeLabels tint={palette.ink} /><View style={[ui.row, { alignItems: 'center' }]}><View style={{ width: '23%', alignItems: 'flex-start' }}><ExtraControls tint={palette.ink} only={['add', 'sleep']} /></View><View style={{ width: '54%' }}><PlaybackButtons large tint={palette.ink} onQueue={p.openAlbums} queueLabel="歌曲封面浏览" /></View><View style={{ width: '23%', alignItems: 'flex-end' }}><ExtraControls tint={palette.ink} only={['segment', 'offline']} /></View></View></View>
    </> : <>
      {/* Reserve a single status line so slow transitions never resize the artwork. */}
      <View style={{ minHeight: Math.max(20, Math.ceil(18 * effectiveFontScale)), paddingHorizontal: 22, alignItems: 'center', justifyContent: 'center' }}>
        <PlaybackFeedback compact fallback={tab === 'lyrics' ? p.current.title + ' · ' + p.current.artist : undefined} />
      </View>
      <View style={{ flex: 1, minHeight: 0 }}>{tab === 'lyrics' ? <LiveLyrics /> : tab === 'queue' ? <QueuePanel /> :
        <CoverContent cover={cover} compact={lowLandscape} width={width} height={height} />}</View>
      {tab !== 'queue' && <View style={{ flexDirection: lowLandscape ? 'row' : 'column', alignItems: lowLandscape ? 'center' : undefined,
        width: '100%', maxWidth: lowLandscape ? 850 : 500, alignSelf: 'center', paddingHorizontal: width < 360 ? 16 : 26,
        paddingBottom: height < 680 ? 8 : 22, paddingTop: 4, gap: lowLandscape ? 20 : height < 680 ? 4 : 12 }}>
        <View style={lowLandscape ? { flex: 1, minWidth: 120 } : undefined}><SeekBar timeLabels /></View>
        <PlaybackButtons large={!lowLandscape && height >= 600} onQueue={p.openAlbums} queueLabel="歌曲封面浏览" />
      </View>}
    </>}
  </SafeAreaView></SafeAreaProvider></Modal>;
}
