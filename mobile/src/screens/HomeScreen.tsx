import React, { useCallback, useMemo, useRef, useState, useEffect } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { isMac, usePageDimensions } from '../lib/desktop';
import { MoreHorizontal, Play, Plus, Radio } from 'lucide-react-native';
import { router, useFocusEffect } from 'expo-router';
import { MusicChip, MusicIcon, MusicText, musicColors as c, musicPagePadding, ProfileAvatar, RoundCover, MUSIC_PAGE_WIDTH } from '../components/MusicUI';
import { Button, Sheet } from '../components/ui';
import { useLibrary } from '../state/LibraryContext';
import { useMusicProfile } from '../state/MusicProfileContext';
import { usePlayer } from '../state/PlayerContext';
import { useSources } from '../state/SourcesContext';
import { useActions } from '../components/LibraryActions';
import { artistKey, artistNames, matchesArtist } from '../lib/music-profile';
import { recommendationArtists, recommendationFingerprint, recommendTracks, shouldRefreshRecommendations } from '../lib/recommendations';
import { homeLibrary } from '../lib/home-library';
import { libraryAlbums } from '../lib/albums';
import { searchAvailableCatalog } from '../lib/catalog-fallback';
import { toLibraryTrack } from '../lib/catalog-search';
import { sourceFetch } from '../lib/source-http';
import { Track } from '../lib/model';
import { HorizontalShelf } from '../components/HorizontalShelf';
import { useTheme } from '../state/ThemeContext';
import { ArtistPortrait, TrackPortrait } from '../components/MusicArtwork';
import { TimeMix } from '../components/TimeMix';
import { OnlinePlaylistShelves } from '../components/OnlinePlaylistShelves';

export function HomeScreen() {
  const { width } = usePageDimensions(), padding = musicPagePadding(width), lib = useLibrary(), player = usePlayer(), actions = useActions();
  const { profile, ready: profileReady, addArtist, editArtist, saveMix } = useMusicProfile(), source = useSources();
  const { setNotice, tracks: libraryTracks } = lib;
  const [filter, setFilter] = useState('全部'), [generating, setGenerating] = useState(false), [mixMenu, setMixMenu] = useState(false);
  const [error, setError] = useState(''), request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const trackById = useMemo(() => new Map(lib.tracks.map(track => [track.id, track])), [lib.tracks]);
  const home = useMemo(() => homeLibrary(lib.library), [lib.library]);
  const byAlbum = useMemo(() => {
    const lookup = new Map<string, ReturnType<typeof libraryAlbums>[number]>();
    for (const album of libraryAlbums(lib.tracks)) for (const id of album.trackIds) lookup.set(id, album);
    return lookup;
  }, [lib.tracks]);
  const taste = useMemo(() => ({ tracks: lib.tracks.filter(track => track.source !== 'demo'), favorites: lib.favorites, history: lib.library.history, followed: profile.artists }), [lib.tracks, lib.favorites, lib.library.history, profile.artists]);
  const mix = useMemo(() => profile.mix.length ? profile.mix : recommendTracks(libraryTracks, taste), [profile.mix, libraryTracks, taste]);
  const pageWidth = Math.min(width, MUSIC_PAGE_WIDTH) - padding * 2;
  const listeningColumns = width >= 1100 ? 3 : width >= 768 ? 2 : 1;
  const listeningStep = pageWidth / listeningColumns;
  const { effectiveFontScale } = useTheme();
  const rowHeight = Math.max(48, Math.ceil(46 * effectiveFontScale)), shelfHeight = rowHeight * 3 + 32;
  const cardSize = width < 600 ? 104 : 152;
  const openPlaylist = (id: string) => router.navigate({ pathname: '/library', params: { playlistId: id, collectionId: '', filter: '' } });
  const recent = useMemo(() => {
    const seen = new Set<string>();
    return home.recent.flatMap(track => {
      const artist = profile.artists.find(a => matchesArtist(track, a.name));
      const album = byAlbum.get(track.id);
      const asArtist = !!artist && (!track.album.trim() || track.album === '未知专辑');
      const id = asArtist ? artist.id : album?.id || track.id;
      if (seen.has(id)) return []; seen.add(id);
      return [{ id, kind: asArtist ? 'artist' : 'album', name: asArtist ? artist.name : album?.name || track.album || track.title, cover: asArtist ? artist.image : album?.cover || track.cover, track, subtitle: asArtist ? '艺人' : `专辑 · ${track.artist}`, open: () => asArtist ? router.navigate({ pathname: '/artist', params: { id: artist.id, name: '', radio: '' } }) : album ? router.navigate({ pathname: '/library', params: { filter: 'albums', albumId: album.id, playlistId: '', collectionId: '' } }) : void player.playTrack(track, home.recent) }];
    }).slice(0, 12);
  }, [home.recent, profile.artists, byAlbum, player]);
  const quickItems = useMemo(() => {
    type QuickItem = { id: string; name: string; cover: string; kind: 'artist' | 'album' | 'playlist'; track?: Track; open: () => void };
    const items: QuickItem[] = [], seen = new Set<string>();
    const artists = [...profile.artists.map(a => ({ name: a.name, image: a.image, id: a.id })), ...home.recent.filter(t => t.source !== 'demo').flatMap(t => artistNames(t.artist).map(name => ({ name, image: '', id: '' })))];
    for (const artist of artists) {
      const key = artistKey(artist.name);
      if (seen.has(key) || items.length >= 4) continue;
      seen.add(key); items.push({ id: `artist:${key}`, name: artist.name, cover: artist.image, kind: 'artist', open: () => router.navigate({ pathname: '/artist', params: { id: artist.id, name: artist.id ? '' : artist.name, radio: '' } }) });
    }
    for (const playlist of home.playlists) {
      const untouchedDemo = ['my-road', 'my-afternoon'].includes(playlist.id) && playlist.trackIds.every(id => trackById.get(id)?.source === 'demo');
      if (untouchedDemo || items.length >= 5) continue;
      items.push({ id: `playlist:${playlist.id}`, name: playlist.name, cover: playlist.cover, kind: 'playlist', open: () => openPlaylist(playlist.id) });
    }
    for (const album of recent) {
      if (items.length >= 5) break;
      if (album.kind !== 'album') continue;
      items.push({ id: `album:${album.id}`, name: album.name, cover: album.cover, kind: 'album', track: album.track, open: album.open });
    }
    return items;
  }, [profile.artists, home.recent, home.playlists, recent, trackById]);
  const firstVisit = !quickItems.length && lib.tracks.some(t => t.source === 'demo');
  const canResume = !player.playing && !player.loading && !player.error && player.ready && player.queue.length > 0 && lib.library.history[0] === player.current.id;
  const generate = useCallback(async (automatic = false) => {
    if (request.current && !request.current.signal.aborted) return;
    const names = recommendationArtists(taste), stamp = recommendationFingerprint(taste);
    if (!names.length) { if (!automatic) addArtist(); return; }
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    setGenerating(true); setError('');
    try {
      const platforms = Object.keys(source.definitions);
      const discovered: Track[] = [];
      let succeeded = 0;
      if (source.status === 'ready' && platforms.length) {
        // Two metadata requests at a time; generating a mix never resolves media URLs.
        for (let index = 0; index < names.length; index += 2) {
          const results = await Promise.allSettled(names.slice(index, index + 2).map(async name => {
            const page = await searchAvailableCatalog(name, platforms, { artist: name, signal: controller.signal, fetchImpl: sourceFetch });
            return page.tracks.map(toLibraryTrack).filter(t => matchesArtist(t, name) && !/片段|伴奏|铃声|剪辑|\bkaraoke\b|\binstrumental\b/i.test(t.title));
          }));
          if (controller.signal.aborted) return;
          results.forEach(r => { if (r.status === 'fulfilled') { succeeded++; discovered.push(...r.value); } });
        }
      }
      if (controller.signal.aborted) return;
      const candidates = [...discovered, ...libraryTracks];
      const relevant = candidates.filter(t => names.some(n => matchesArtist(t, n)));
      const next = recommendTracks(relevant.length ? relevant : candidates, taste);
      if (!next.length) { setError('暂时没有找到歌曲，请到搜索页添加喜欢的音乐后重试。'); return; }
      if (names.length && !discovered.length && !relevant.length) { setError(source.status !== 'ready' ? '请在设置中连接音源，再为你查找这些歌手的歌曲。' : succeeded ? '暂时没有找到这些歌手的歌曲，可以换一个搜索平台后重试。' : '歌曲搜索暂时未成功，请稍后重试。'); return; }
      if (automatic && profile.mix.length && source.status === 'ready' && !discovered.length) { setError('在线推荐暂时未更新，已保留原来的歌曲。稍后可以重试。'); return; }
      saveMix(next, stamp); if (!automatic) setNotice(`已根据你的音乐品味生成 ${next.length} 首推荐`);
    } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '推荐生成失败，请重试。'); }
    finally { if (request.current === controller) { request.current = null; setGenerating(false); } }
  }, [taste, source.definitions, source.status, libraryTracks, profile.mix.length, addArtist, saveMix, setNotice]);
  useFocusEffect(useCallback(() => {
    if (!lib.ready || !profileReady || source.status === 'loading' || !recommendationArtists(taste).length) return;
    if (!shouldRefreshRecommendations(profile.recommendationStamp, recommendationFingerprint(taste))) return;
    // Preserve an existing online mix while its source is unavailable.
    if (profile.mix.length && source.status !== 'ready') return;
    const timer = setTimeout(() => void generate(true), 350);
    return () => { clearTimeout(timer); request.current?.abort(); };
  }, [lib.ready, profileReady, source.status, profile.recommendationStamp, profile.mix.length, taste, generate]));
  const savePlaylist = () => {
    if (!mix.length) return;
    try {
      lib.addTracks(mix.filter(t => !trackById.has(t.id)));
      const name = `为你打造 · ${new Date().getMonth() + 1}/${new Date().getDate()}`;
      const existing = lib.playlists.find(p => p.name === name);
      const playlist = existing || lib.createPlaylist(name, '根据你添加的艺人、喜欢和最近播放生成。', mix[0].cover, mix.map(t => t.id));
      if (existing) lib.addManyToPlaylist(existing.id, mix.map(t => t.id));
      setMixMenu(false); openPlaylist(playlist.id);
    } catch (e) { lib.setNotice(e instanceof Error ? e.message : '歌单保存失败，请重试'); }
  };
  return <ScrollView testID="music-home" stickyHeaderIndices={[0]} style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ paddingTop: isMac ? 14 : width < 768 ? 2 : 20, paddingBottom: isMac ? 28 : 156, width: '100%', maxWidth: MUSIC_PAGE_WIDTH, alignSelf: 'center' }} showsVerticalScrollIndicator={isMac}>
    <View style={{ backgroundColor: c.bg, zIndex: 1, paddingHorizontal: padding, paddingBottom: 10 }}>
      {isMac && <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}><MusicText accessibilityRole="header" style={{ flex: 1, fontSize: 30, lineHeight: 40, fontWeight: '700' }}>主页</MusicText><ProfileAvatar /></View>}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>{!isMac && <ProfileAvatar />}{['全部', '音乐'].map(tab => <MusicChip key={tab} selected={filter === tab} onPress={() => setFilter(tab)}>{tab}</MusicChip>)}
        {canResume ? <Pressable accessibilityRole="button" accessibilityLabel={'继续播放 ' + player.current.title} onPress={player.toggle}
          style={({ pressed }) => ({ flex: 1, minHeight: 44, justifyContent: 'flex-end', flexDirection: 'row', gap: 6, alignItems: 'center', opacity: pressed ? .55 : 1 })}>
          <Play color={c.green} fill={c.green} size={15} /><MusicText numberOfLines={1} style={{ fontSize: 13 }}>{player.current.title}</MusicText>
        </Pressable> : !quickItems.length && <Pressable accessibilityRole="button" accessibilityLabel="选择喜欢的歌手" onPress={addArtist}
          style={{ marginLeft: 'auto', minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 3 }}>
          <Plus size={16} color={c.muted} />{width / effectiveFontScale >= 310 && <MusicText style={{ fontSize: 13, color: c.muted }}>添加歌手</MusicText>}
        </Pressable>}
      </View>
    </View>
    <View style={{ paddingHorizontal: padding, flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {quickItems.map(item => <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`打开 ${item.name}`} onPress={item.open} style={({ pressed }) => ({ width: (pageWidth - 8) / 2, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: width < 600 ? 48 : 64, borderRadius: 4, backgroundColor: c.card, overflow: 'hidden', opacity: pressed ? .7 : 1 })}>{item.kind === 'artist' ? <ArtistPortrait name={item.name} image={item.cover} size={width < 600 ? 48 : 64} /> : item.track ? <TrackPortrait track={item.track} label={item.name} size={width < 600 ? 48 : 64} /> : <RoundCover cover={item.cover} size={width < 600 ? 48 : 64} name={item.name} />}<MusicText numberOfLines={2} style={{ flex: 1, fontWeight: '700', fontSize: width < 600 ? 14 : 16, lineHeight: width < 600 ? 20 : 24, paddingRight: 8 }}>{item.name}</MusicText></Pressable>)}

    </View>
    {firstVisit && <TimeMix padding={padding} featured />}
    <View style={{ marginTop: firstVisit ? 12 : 26, paddingHorizontal: padding }}>
      <Pressable accessibilityRole="button" accessibilityLabel="打造专属推荐歌单" disabled={generating} onPress={() => void generate()} style={{ minHeight: 20, flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start' }}>
        <MusicText style={{ color: c.muted, fontSize: 13, lineHeight: 20 }}>{mix.length > 0 && mix.every(t => t.source === 'demo') ? '拾音原创试听 · 点击定制推荐' : '根据你的收藏和最近播放挑选'}</MusicText>
        {generating && <ActivityIndicator size={12} color={c.green} />}
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="专属推荐歌单选项" onPress={() => setMixMenu(true)} style={{ minHeight: 40, justifyContent: 'center', alignSelf: 'flex-start' }}><MusicText accessibilityRole="header" style={{ fontSize: 25, lineHeight: 36, fontWeight: '700' }}>开始收听</MusicText></Pressable>
    </View>
    {mix.length ? <HorizontalShelf testID="listening-shelf" accessibilityLabel="开始收听，左右滑动浏览更多歌曲" step={listeningStep} resetKey={mix.map(track => track.id).join(':')} contentContainerStyle={{ paddingHorizontal: padding }} style={{ flexGrow: 0, marginTop: 10 }}>
      {Array.from({ length: Math.max(1, Math.ceil(mix.length / 3)) }, (_, page) => <View testID={`listening-page-${page}`} key={page} style={{ width: listeningStep, flexShrink: 0, minHeight: shelfHeight, paddingRight: 16, gap: 16 }}>
        {mix.slice(page * 3, page * 3 + 3).map(track => <View key={track.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: rowHeight }}>
          <Pressable accessibilityRole="button" accessibilityLabel={`开始收听 ${track.title}`} onPress={() => void player.playTrack(track, mix)} style={({ pressed }) => ({ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: rowHeight, opacity: pressed ? .65 : 1 })}>
            <TrackPortrait track={track} size={48} />
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}><MusicText numberOfLines={1} style={{ fontSize: 16, lineHeight: 24, fontWeight: '700', color: player.playing && player.current.id === track.id ? c.green : c.text }}>{track.title}</MusicText><MusicText numberOfLines={1} style={{ fontSize: 14, lineHeight: 20, fontWeight: '400', color: c.muted }}>{track.artist}</MusicText></View>
          </Pressable>
          <MusicIcon icon={MoreHorizontal} size={23} label={`更多推荐歌曲 ${track.title}`} onPress={() => actions.more(track)} />
        </View>)}
      </View>)}
    </HorizontalShelf> : <View testID="recommendations-empty" style={{ paddingHorizontal: padding, paddingVertical: 16, gap: 8 }}><MusicText style={{ color: c.muted, fontSize: 13, lineHeight: 20 }}>{generating ? '正在为你挑选歌曲…' : '添加喜欢的歌手，或点赞、收听歌曲后，会在这里为你推荐。'}</MusicText><Pressable accessibilityRole="button" accessibilityLabel="添加歌手以生成推荐" onPress={addArtist} style={{ minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center' }}><MusicText style={{ color: c.green, fontSize: 14, fontWeight: '600' }}>添加喜欢的歌手</MusicText></Pressable></View>}
    {!!error && <MusicText accessibilityRole="alert" style={{ color: '#DEDEDE', fontSize: 13, lineHeight: 20, paddingHorizontal: padding, marginTop: 12 }}>{error}</MusicText>}
    {recent.length > 0 && <>
    <View style={{ paddingLeft: padding, paddingRight: padding - 6, marginTop: 28, height: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
      <MusicText accessibilityRole="header" style={{ fontSize: 25, lineHeight: 36, fontWeight: '700' }}>最近播放</MusicText>
      <Pressable accessibilityRole="button" accessibilityLabel="显示全部最近播放" onPress={() => router.navigate({ pathname: '/library', params: { filter: 'recent', playlistId: '', collectionId: '' } })} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 }}><MusicText style={{ color: c.muted, fontSize: 13, lineHeight: 20, fontWeight: '600' }}>显示全部</MusicText></Pressable>
    </View>
    <HorizontalShelf testID="recent-shelf" accessibilityLabel="最近播放，左右滑动浏览更多专辑" step={cardSize + 20} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: padding, gap: 20 }}>
      {recent.map(item => <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`最近播放 ${item.name}`} onPress={item.open} style={({ pressed }) => ({ width: cardSize, minWidth: 0, opacity: pressed ? .65 : 1 })}>
        {item.kind === 'artist' ? <ArtistPortrait name={item.name} image={item.cover} size={cardSize} /> : <TrackPortrait track={item.track} label={item.name} size={cardSize} />}
        <MusicText numberOfLines={1} style={{ fontSize: 14, lineHeight: 21, fontWeight: '600', marginTop: 9 }}>{item.name}</MusicText>
        <MusicText numberOfLines={2} style={{ color: c.muted, fontSize: 14, lineHeight: 21 }}>{item.subtitle}</MusicText>
      </Pressable>)}
    </HorizontalShelf>
    </>}
    {profile.artists.length > 0 && <>
    <View style={{ paddingHorizontal: padding, marginTop: 24, marginBottom: 16, height: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}><MusicText accessibilityRole="header" style={{ fontSize: 25, lineHeight: 36, fontWeight: '700' }}>热门电台</MusicText><MusicIcon icon={Plus} label="添加喜欢的歌手" onPress={addArtist} /></View>
    <HorizontalShelf testID="artist-radio-shelf" accessibilityLabel="艺人电台，左右滑动浏览" step={cardSize + 20} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: padding, gap: 20 }}>
      {profile.artists.map(a => <Pressable key={a.id} accessibilityRole="button" accessibilityLabel={`艺人 ${a.name} 的电台`} onPress={() => router.navigate({ pathname: '/artist', params: { id: a.id, radio: '1' } })} onLongPress={() => editArtist(a)} style={{ width: cardSize }}><ArtistPortrait name={a.name} image={a.image} size={cardSize} /><MusicText numberOfLines={1} style={{ fontSize: 14, lineHeight: 21, fontWeight: '600', marginTop: 9 }}>{a.name}的电台</MusicText><MusicText style={{ color: c.muted, fontSize: 14, lineHeight: 21 }}>电台</MusicText></Pressable>)}
      <Pressable accessibilityRole="button" accessibilityLabel="添加艺人到主页" onPress={addArtist} style={{ width: cardSize }}><View style={{ width: cardSize, height: cardSize, borderRadius: cardSize / 2, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center' }}><Radio size={35} color="#A7A7A7" strokeWidth={1.3} /></View><MusicText style={{ fontSize: 14, lineHeight: 21, fontWeight: '600', marginTop: 9 }}>添加艺人</MusicText></Pressable>
    </HorizontalShelf>
    </>}
    {!firstVisit && <TimeMix padding={padding} />}
    {filter === '全部' && <OnlinePlaylistShelves />}
    <Sheet visible={mixMenu} title="为你打造" onClose={() => setMixMenu(false)}><MusicText style={{ color: c.muted }}>根据你添加的歌手、喜欢的歌曲和最近播放挑选歌曲。听得越多，推荐会越贴近你的口味。</MusicText><Button disabled={generating} onPress={() => { setMixMenu(false); void generate(); }}>更新推荐</Button><Button onPress={savePlaylist} disabled={!mix.length}>保存到音乐库</Button><Button variant="ghost" onPress={() => { setMixMenu(false); addArtist(); }}>添加喜欢的歌手</Button></Sheet>
  </ScrollView>;
}
