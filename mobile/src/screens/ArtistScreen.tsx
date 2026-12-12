import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, View } from 'react-native';
import { usePageDimensions } from '../lib/desktop';
import { ArrowLeft, MoreHorizontal, Play } from 'lucide-react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { MusicIcon, MusicText, musicColors as c, musicPagePadding, MUSIC_PAGE_WIDTH } from '../components/MusicUI';
import { Button } from '../components/ui';
import { TrackRow } from '../components/TrackRow';
import { useMusicProfile } from '../state/MusicProfileContext';
import { useLibrary } from '../state/LibraryContext';
import { usePlayer } from '../state/PlayerContext';
import { useSources } from '../state/SourcesContext';
import { CATALOG_PLATFORMS, SourcePlatform, toLibraryTrack } from '../lib/catalog-search';
import { searchAvailableCatalog } from '../lib/catalog-fallback';
import { matchesArtist } from '../lib/music-profile';
import { sourceFetch } from '../lib/source-http';
import { Track } from '../lib/model';
import { ArtistPortrait } from '../components/MusicArtwork';
import { uniqueRecordings } from '../lib/recording-identity';

export function ArtistScreen() {
  const { id = '', name = '', radio } = useLocalSearchParams<{ id?: string; name?: string; radio?: string }>(), { profile, ready, editArtist } = useMusicProfile(), lib = useLibrary(), source = useSources(), player = usePlayer();
  const { width } = usePageDimensions(), padding = musicPagePadding(width), followed = profile.artists.find(a => a.id === id || !id && a.name === name), artistId = id || `name:${name}`;
  const artist = useMemo(() => followed || (!id && name.trim() && name.length <= 100 ? { id: '', name: name.trim(), image: '', addedAt: 0 } : undefined), [followed, id, name]);
  const [loaded, setLoaded] = useState<{ id: string; tracks: Track[]; page: number; hasMore: boolean; platform: SourcePlatform } | null>(null), [loading, setLoading] = useState(false), [error, setError] = useState('');
  const request = useRef<AbortController | null>(null), failedPage = useRef(1);
  const platforms = Object.keys(source.definitions), platformKey = platforms.join(':'), catalogKey = `${source.active?.id}:${artistId}`;
  const local = useMemo(() => artist ? uniqueRecordings(lib.tracks.filter(t => matchesArtist(t, artist.name))) : [], [artist, lib.tracks]);
  // The online catalogue is authoritative. Saving a played/liked song into the
  // library must never promote it to the top or inject it into this artist list.
  const tracks = loaded?.id === catalogKey ? loaded.tracks : source.active ? [] : local;
  const ordering = loaded?.id === catalogKey ? `${CATALOG_PLATFORMS.find(p => p.id === loaded.platform)?.name ?? ''}搜索顺序` : source.active ? '正在加载搜索顺序' : '音乐库顺序';
  const run = async (page = 1) => {
    if (!artist || source.status !== 'ready') return;
    failedPage.current = page;
    request.current?.abort(); const controller = new AbortController(); request.current = controller; setLoading(true); setError('');
    try {
      const platform = page > 1 && loaded?.id === catalogKey ? loaded.platform : undefined;
      const result = await searchAvailableCatalog(artist.name, platforms, { page, artist: artist.name, platform, signal: controller.signal, fetchImpl: sourceFetch });
      if (controller.signal.aborted) return;
      const found = result.tracks.map(toLibraryTrack).filter(t => matchesArtist(t, artist.name));
      setLoaded(current => {
        const previous = page > 1 && current?.id === catalogKey ? current.tracks : [];
        const ordered = uniqueRecordings([...previous, ...found]).slice(0, 1000);
        return { id: catalogKey, tracks: ordered, page, hasMore: result.hasMore && ordered.length < 1000 && (page === 1 || ordered.length > previous.length), platform: result.platform };
      });
    } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '歌曲暂时无法加载，请重试。'); }
    finally { if (request.current === controller) setLoading(false); }
  };
  useEffect(() => { const timer = setTimeout(() => { if (artist && source.status === 'ready') void run(); }, 0); return () => { clearTimeout(timer); request.current?.abort(); }; }, [catalogKey, artist?.name, platformKey, source.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const station = radio === '1';
  const back = () => station ? router.navigate('/') : router.navigate({ pathname: '/library', params: { playlistId: '', collectionId: '', albumId: '', filter: '' } });
  return <FlatList testID="artist-tracks" data={tracks} keyExtractor={t => t.id} style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ paddingHorizontal: padding, paddingBottom: 32, paddingTop: 12, width: '100%', maxWidth: MUSIC_PAGE_WIDTH, alignSelf: 'center' }} renderItem={({ item, index }) => <TrackRow track={item} tracks={tracks} index={index} ordered />} ListHeaderComponent={<View style={{ gap: 16, marginBottom: 20 }}><View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><MusicIcon icon={ArrowLeft} label={station ? '返回主页' : '返回音乐库'} onPress={back} />{artist && <MusicIcon icon={MoreHorizontal} label={followed ? '编辑艺人资料' : '添加艺人到音乐库'} onPress={() => editArtist(artist)} />}</View>{artist ? <><View style={{ alignItems: 'center', gap: 15 }}><ArtistPortrait name={artist.name} image={artist.image} size={width < 600 ? 150 : 190} /><MusicText accessibilityRole="header" style={{ fontSize: 30, lineHeight: 42, fontWeight: '700' }}>{artist.name}{station ? '的电台' : ''}</MusicText><MusicText style={{ color: c.muted, fontSize: 13 }}>{station ? '艺人电台' : '艺人'} · {tracks.length} 首歌曲</MusicText></View><Pressable accessibilityRole="button" accessibilityLabel={station ? `播放 ${artist.name} 的电台` : `播放 ${artist.name} 的歌曲`} disabled={!tracks.length} onPress={() => void player.playTrack(tracks[0], tracks, { mode: 'order' })} style={({ pressed }) => ({ alignSelf: 'flex-end', width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: c.green, opacity: !tracks.length ? .4 : pressed ? .7 : 1 })}><Play size={26} color="#111111" fill="#111111" /></Pressable><View style={{ gap: 8 }}><MusicText accessibilityRole="header" style={{ fontSize: 22, fontWeight: '700' }}>歌曲</MusicText><MusicText testID="artist-ordering" style={{ color: c.muted, fontSize: 12 }}>{ordering}</MusicText></View></> : <MusicText>{ready ? '这位艺人尚未添加或已被移除。' : '正在读取艺人…'}</MusicText>}</View>} ListFooterComponent={<View style={{ paddingVertical: 18, gap: 12 }}>{loading && <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}><ActivityIndicator color={c.green} size="small" /><MusicText style={{ color: c.muted, fontSize: 13 }}>正在查找歌曲…</MusicText></View>}{!!error && <><MusicText accessibilityRole="alert" style={{ fontSize: 13 }}>{error}</MusicText><Button onPress={() => void run(failedPage.current)}>重试</Button></>}{!loading && !error && artist && !tracks.length && <MusicText style={{ color: c.muted, fontSize: 13 }}>{source.status === 'ready' ? '暂时没有找到相关歌曲，请重试搜索。' : '连接音乐源后可查看这位歌手的更多歌曲。'}</MusicText>}{!loading && loaded?.id === catalogKey && loaded.hasMore && !error && <Button variant="ghost" onPress={() => void run(loaded.page + 1)}>加载更多歌曲</Button>}</View>} />;
}
