import React, { useEffect, useRef, useState } from 'react';
import { Image, Platform, View } from 'react-native';
import { Disc3, UserRound } from 'lucide-react-native';
import { artwork } from '../data/catalog';
import { Track } from '../lib/model';
import { ArtworkRequest, artworkKey } from '../lib/music-artwork';
import { musicArtwork, retryMissingArtwork } from '../lib/artwork-store';
import { artistNames } from '../lib/music-profile';
import { neteaseCoverMetadata, neteaseTrackId } from '../lib/netease-artwork';
import { useHighResolutionCover } from './useHighResolutionCover';

const embedded = (image: string) => image.startsWith('data:image/');
const remote = (image: string) => image.startsWith('https://');
function Artwork({ request, fallback, size, label, enabled = true, allowBuiltin = false, round = true }: { request: ArtworkRequest; fallback: string; size: number; label: string; enabled?: boolean; allowBuiltin?: boolean; round?: boolean }) {
  const root = useRef<React.ElementRef<typeof View>>(null), [seen, setSeen] = useState(Platform.OS !== 'web');
  const key = artworkKey(request);
  const [loaded, setLoaded] = useState({ key: '', url: '', portrait: false });
  const [failed, setFailed] = useState<string[]>([]);
  const hasProvidedImage = !failed.includes(fallback) && (embedded(fallback) || remote(fallback) || allowBuiltin && !!artwork[fallback]);
  const needsLookup = enabled && !hasProvidedImage;
  useEffect(() => {
    if (!needsLookup || Platform.OS !== 'web') return;
    const element = root.current as unknown as HTMLElement;
    const observer = new IntersectionObserver(items => setSeen(items.some(i => i.isIntersecting)), { rootMargin: '80px' });
    observer.observe(element); return () => observer.disconnect();
  }, [needsLookup]);
  const name = request.name, artist = request.kind === 'album' ? request.artist : '', kind = request.kind;
  const neteaseId = request.kind === 'album' ? request.neteaseId : undefined;
  useEffect(() => {
    if (!needsLookup || !seen) return;
    let alive = true, busy = false, resolved = false, retryRequested = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const value: ArtworkRequest = kind === 'artist' ? { kind, name } : { kind, name, artist, neteaseId };
    const primaryArtist = kind === 'album' && !neteaseId ? artistNames(artist)[0] : '';
    const portrait: ArtworkRequest | undefined = primaryArtist ? { kind: 'artist', name: primaryArtist } : undefined;
    const load = async (retry = false) => {
      if (!alive) return;
      if (busy) { retryRequested ||= retry; return; }
      busy = true; clearTimeout(retryTimer);
      if (retry) { retryMissingArtwork(value); if (portrait) retryMissingArtwork(portrait); }
      let url = await musicArtwork(value, failed), usingPortrait = kind === 'artist';
      if (!url && portrait) { url = await musicArtwork(portrait, failed); usingPortrait = true; }
      busy = false;
      if (!alive) return;
      resolved = !!url; setLoaded({ key, url, portrait: usingPortrait });
      if (retryRequested) { retryRequested = false; void load(true); }
      else if (!url) retryTimer = setTimeout(() => void load(true), 60_000);
    };
    const retry = () => { if (!resolved && (Platform.OS !== 'web' || document.visibilityState !== 'hidden')) void load(true); };
    void load();
    if (Platform.OS === 'web') { window.addEventListener('online', retry); window.addEventListener('focus', retry); document.addEventListener('visibilitychange', retry); }
    return () => {
      alive = false; clearTimeout(retryTimer);
      if (Platform.OS === 'web') { window.removeEventListener('online', retry); window.removeEventListener('focus', retry); document.removeEventListener('visibilitychange', retry); }
    };
  }, [key, name, artist, kind, neteaseId, needsLookup, seen, failed]);
  const image = [embedded(fallback) ? fallback : '', loaded.key === key ? loaded.url : '', remote(fallback) || allowBuiltin ? fallback : ''].find(url => url && !failed.includes(url));
  const largeImage = useHighResolutionCover(image || '', size >= 128);
  const displayed = largeImage && !failed.includes(largeImage) ? largeImage : image;
  const Icon = kind === 'artist' ? UserRound : Disc3;
  return <View ref={root} accessibilityLabel={image ? loaded.key === key && loaded.url === image && loaded.portrait ? `${label}，歌手头像` : label : `${label}，暂无封面`} style={{ width: size, height: size, borderRadius: round ? size / 2 : 10, overflow: 'hidden', backgroundColor: '#282828', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
    {displayed ? <Image source={artwork[displayed] || { uri: displayed }} resizeMode="cover" onError={() => setFailed(before => before.includes(displayed) ? before : [...before, displayed].slice(-8))} style={{ width: size, height: size }} /> : <Icon size={size * .42} strokeWidth={1.2} color="#989898" />}
  </View>;
}
export function ArtistPortrait({ name, image = '', size }: { name: string; image?: string; size: number }) { return <Artwork request={{ kind: 'artist', name }} fallback={image} size={size} label={name} />; }
export function TrackPortrait({ track, size, label = track.title, enabled = true, round = true }: { track: Track; size: number; label?: string; enabled?: boolean; round?: boolean }) {
  const neteaseId = neteaseTrackId(track);
  const cover = neteaseId ? neteaseCoverMetadata(track) : track.cover;
  return <Artwork request={{ kind: 'album', name: track.title, artist: track.artist, neteaseId }} fallback={cover} size={size} label={label} enabled={enabled} allowBuiltin={track.source !== 'custom'} round={round} />;
}
