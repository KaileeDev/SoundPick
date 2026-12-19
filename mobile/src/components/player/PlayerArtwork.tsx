import React, { useEffect, useMemo, useState } from 'react';
import { Image, ImageSourcePropType, Platform, StyleSheet, useWindowDimensions, View, type ViewProps } from 'react-native';
import NativeMaskedView from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Asset } from 'expo-asset';
import { Disc3 } from 'lucide-react-native';
import Svg, { Defs, G, Image as SvgImage, LinearGradient as SvgGradient, Mask, Rect, Stop } from 'react-native-svg';
import { artwork } from '../../data/catalog';
import { usePlayerAppearance } from '../../state/ThemeContext';
import { isMusicArtworkURL } from '../../lib/music-artwork';
import { playerCoverChoices } from '../../lib/cover-resolution';
import { neteaseCoverMetadata, neteaseTrackId } from '../../lib/netease-artwork';
import { upcomingTrack } from '../../lib/queue';
import { useForeground } from '../../state/useForeground';
import { usePlayer } from '../../state/PlayerContext';
import { compactPalette, FALLBACK_PLAYER_COLOR, playerPalette, PlayerPalette, RGB, sampledPngColor } from '../../lib/player-palette';
export { transparentColor } from '../../lib/player-palette';

// The module's declaration still extends React Native's former NativeMethods type.
const MaskedView = NativeMaskedView as unknown as React.ComponentType<ViewProps & { maskElement: React.ReactElement }>;
const samples = new Map<string, Promise<RGB>>();
function sourceForCover(cover: string): ImageSourcePropType {
  const external = /^https:\/\//.test(cover) || /^data:image\/jpeg;base64,[A-Za-z0-9+/=]{1,12000}$/.test(cover);
  return artwork[cover] || (external ? { uri: cover } : artwork.coast);
}
async function sampleCover(cover: string): Promise<RGB> {
  const module = artwork[cover] || (!/^https:\/\/|^data:image\/jpeg;base64,/.test(cover) ? artwork.coast : null);
  let uri = cover;
  if (module) {
    const source = Asset.fromModule(module);
    // Android release images can be marked downloaded with only a drawable name.
    // Materialize those resources as files before handing them to the image decoder.
    const asset = Platform.OS === 'android' && !source.uri.includes(':') ? new Asset(source) : source;
    await asset.downloadAsync();
    uri = asset.localUri || asset.uri;
  }
  const context = ImageManipulator.manipulate(uri);
  try {
    context.resize({ width: 8, height: 8 });
    const image = await context.renderAsync();
    try {
      const saved = await image.saveAsync({ format: SaveFormat.PNG, base64: true });
      return sampledPngColor(saved.base64 || '') || FALLBACK_PLAYER_COLOR;
    } finally { image.release(); }
  } finally { context.release(); }
}
export function usePlayerPalette(cover: string, enabled: boolean, compact = false): PlayerPalette {
  const foreground = useForeground();
  const visible = Platform.OS === 'web' || foreground;
  const { dark } = usePlayerAppearance(), [sample, setSample] = useState<{ cover: string; color: RGB } | null>(null);
  useEffect(() => {
    if (!enabled || !visible) return;
    let alive = true;
    if (!samples.has(cover)) {
      if (samples.size >= 48) samples.delete(samples.keys().next().value!);
      samples.set(cover, sampleCover(cover).catch(() => FALLBACK_PLAYER_COLOR));
    }
    void samples.get(cover)!.then(color => { if (alive) setSample({ cover, color }); });
    return () => { alive = false; };
  }, [cover, enabled, visible]);
  const color = sample?.cover === cover ? sample.color : FALLBACK_PLAYER_COLOR;
  return useMemo(() => compact ? compactPalette(color, dark) : playerPalette(color, dark), [color, dark, compact]);
}
export function PlayerBackdrop({ palette }: { palette: PlayerPalette }) {
  return <View pointerEvents="none" testID="player-artwork-backdrop" style={[StyleSheet.absoluteFill, { backgroundColor: palette.background }]}>
    <LinearGradient colors={[palette.highlight, palette.background, palette.edge]} locations={[0, .66, 1]} start={{ x: .28, y: 0 }} end={{ x: .96, y: .84 }} style={StyleSheet.absoluteFill} />
  </View>;
}
// SVG's web implementation forwards image errors to the DOM. Its shared
// native declaration only lists onLoad, so type this web-only prop here.
const WebCoverImage = SvgImage as React.ComponentType<React.ComponentProps<typeof SvgImage> & { onError?: () => void }>;

function useNextArtwork(cover: string) {
  const { current, queue, nextTrackId, mode, playOnce } = usePlayer();
  const foreground = useForeground();
  const candidate = useMemo(() => {
    if (!foreground && Platform.OS !== 'web') return '';
    const next = upcomingTrack(queue, current.id, nextTrackId, mode === 'order', playOnce);
    if (!next || next.id === current.id) return '';
    const name = neteaseTrackId(next) ? neteaseCoverMetadata(next) : next.cover;
    // Do not search by title or contact arbitrary hosts for speculative loading.
    if (name === cover) return '';
    if (Object.hasOwn(artwork, name)) return name;
    if (!name.startsWith('https://') || name.length > 2048) return '';
    const kuwo = /^https:\/\/img[1-4]\.kuwo\.cn\/star\/albumcover\/\d{2,4}\//.test(name);
    return kuwo || isMusicArtworkURL(name) ? name : '';
  }, [foreground, current.id, queue, nextTrackId, mode, playOnce, cover]);
  const [prepared, setPrepared] = useState('');
  useEffect(() => {
    if (!candidate) return;
    // Skip intermediate requests when the user taps through a queue quickly.
    const timer = setTimeout(() => setPrepared(candidate), 320);
    return () => clearTimeout(timer);
  }, [candidate]);
  return prepared === candidate ? prepared : '';
}

type ArtSize = { size: number; radius?: number; svg?: boolean };
function ArtworkLayer({ choices, size, radius, svg, visible }: ArtSize & { choices: string[]; visible: boolean }) {
  const [index, setIndex] = useState(0);
  const uri = choices[index];
  const onError = () => { if (index + 1 < choices.length) setIndex(index + 1); };
  const source = sourceForCover(uri);
  const opacity = visible ? 1 : 0;
  if (svg) return <WebCoverImage key={uri} opacity={opacity} onError={onError} mask="url(#art-right-mask)" href={source}
    width="100" height="100" preserveAspectRatio="xMidYMid slice" />;
  return <Image key={uri} source={source} fadeDuration={0} onError={onError} resizeMode="cover" accessible={false}
    style={{ position: 'absolute', top: 0, left: 0, width: size, height: size, borderRadius: radius, opacity }} />;
}

// Keep at most one decoded neighbor. Retain its keyed image view when it
// becomes current, so a track change never needs an intermediate thumbnail.
const ArtworkLayers = React.memo(function ArtworkLayers({ cover, next, ...layout }: ArtSize & { cover: string; next?: string }) {
  const { scale } = useWindowDimensions();
  const foreground = useForeground();
  // The system media session owns its own artwork. Release large UI
  // layers while hidden and decode the current track again on return.
  if (!foreground && Platform.OS !== 'web') return null;
  const pixels = Math.ceil(layout.size * scale);
  const names = next && next !== cover ? [cover, next] : [cover];
  return <>{names.map((name, i) => {
    const choices = playerCoverChoices(name, pixels);
    return <ArtworkLayer key={name + '|' + choices.length} choices={choices} {...layout} visible={i === 0} />;
  })}</>;
});

export function PlayerCover({ cover, size, radius, next }: { cover: string; size: number; radius: number; next?: string }) {
  return <View style={{ width: size, height: size, borderRadius: radius, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(127,127,127,.12)' }}>
    <Disc3 size={size * .18} color="rgba(127,127,127,.45)" strokeWidth={1.25} />
    <ArtworkLayers cover={cover} size={size} radius={radius} next={next} />
  </View>;
}

export function NowPlayingCover({ cover, size, radius = 14 }: ArtSize & { cover: string }) {
  const next = useNextArtwork(cover);
  return <PlayerCover cover={cover} size={size} radius={radius} next={next} />;
}

export function PlayerArtwork({ cover, title, size, height = size }: { cover: string; title: string; size: number; height?: number }) {
  const next = useNextArtwork(cover);
  const visibleHeight = height / size * 100;
  const svg = { width: size, height, viewBox: `0 0 100 ${visibleHeight}` };
  // White gradients give the same opacity for alpha and luminance masks on both SVG versions.
  const fades = <Defs>
    <SvgGradient id="art-bottom" x1="0%" y1="0%" x2="0%" y2="100%">
      <Stop offset={0} stopColor="white" stopOpacity={0} />
      <Stop offset={0.12} stopColor="white" />
      <Stop offset={0.68} stopColor="white" />
      <Stop offset={1} stopColor="white" stopOpacity={0} />
    </SvgGradient>
    <SvgGradient id="art-right" x1="0%" y1="0%" x2="100%" y2="0%">
      <Stop offset={0} stopColor="white" />
      <Stop offset={0.77} stopColor="white" />
      <Stop offset={1} stopColor="white" stopOpacity={0} />
    </SvgGradient>
    <Mask id="art-bottom-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height={visibleHeight}><Rect width="100" height={visibleHeight} fill="url(#art-bottom)" /></Mask>
    {Platform.OS === 'web' && <Mask id="art-right-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><Rect width="100" height="100" fill="url(#art-right)" /></Mask>}
  </Defs>;
  return <View accessible accessibilityLabel={`${title} 封面`} testID="player-masked-artwork" style={{ width: size, height }}>
    {Platform.OS === 'web' ? <Svg {...svg}>
      {fades}
      <G mask="url(#art-bottom-mask)"><ArtworkLayers cover={cover} size={size} next={next} svg /></G>
    </Svg> : <MaskedView style={StyleSheet.absoluteFill} maskElement={<Svg {...svg}>
      {fades}
      <Rect width="100" height={visibleHeight} fill="url(#art-right)" mask="url(#art-bottom-mask)" />
    </Svg>}>
      {/* Only the edge fade is drawn into SVG. Decode the artwork at native image size. */}
      <ArtworkLayers cover={cover} size={size} next={next} />
    </MaskedView>}
  </View>;
}
