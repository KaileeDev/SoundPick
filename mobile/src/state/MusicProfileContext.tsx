import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Pressable, View } from 'react-native';
import { Check, ImagePlus, Plus, Search, UserRound } from 'lucide-react-native';
import { artistKey, artistNames, decodeProfile, EMPTY_PROFILE, FollowedArtist, MusicProfile } from '../lib/music-profile';
import { newId, pickPlaylistCover } from '../lib/files';
import { Track } from '../lib/model';
import { useLibrary } from './LibraryContext';
import { MusicThemeProvider } from './ThemeContext';
import { Button, Cover, Field, Label, Sheet } from '../components/ui';
import { useSources } from './SourcesContext';
import { searchAvailableCatalog } from '../lib/catalog-fallback';
import { usePlayer } from './PlayerContext';
import { sourceFetch } from '../lib/source-http';
import { RecommendationFingerprint } from '../lib/recommendation-state';

export type { FollowedArtist } from '../lib/music-profile';
const KEY = 'soundpick.music-profile.v1';
type ProfileContext = { profile: MusicProfile; ready: boolean; editProfile: () => void; addArtist: () => void; editArtist: (artist: FollowedArtist) => void; removeArtist: (id: string) => void; saveMix: (tracks: Track[], stamp?: RecommendationFingerprint) => void };
const Context = createContext<ProfileContext | null>(null);
export function useMusicProfile() { const value = useContext(Context); if (!value) throw new Error('Missing MusicProfileProvider'); return value; }
export function MusicProfileProvider({ children }: React.PropsWithChildren) {
  const [profile, setProfile] = useState<MusicProfile>(EMPTY_PROFILE), [ready, setReady] = useState(false);
  const latest = useRef(profile), writes = useRef(Promise.resolve()), alive = useRef(true);
  const lib = useLibrary(), player = usePlayer(), source = useSources();
  const notice = useRef(lib.setNotice);
  useLayoutEffect(() => { notice.current = lib.setNotice; }, [lib.setNotice]);
  const [modal, setModal] = useState<'profile' | 'artist' | null>(null), [editing, setEditing] = useState<FollowedArtist | null>(null);
  const [name, setName] = useState(''), [image, setImage] = useState(''), [error, setError] = useState(''), [picking, setPicking] = useState(false);
  const [found, setFound] = useState<{ name: string; image: string }[]>([]), [finding, setFinding] = useState(false), request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => { alive.current = true; void AsyncStorage.getItem(KEY).then(raw => { if (alive.current) { const value = decodeProfile(raw); latest.current = value; setProfile(value); } }, () => lib.setNotice('个人资料暂时无法读取，请重新打开应用。')).finally(() => { if (alive.current) setReady(true); }); return () => { alive.current = false; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const change = useCallback((patch: Partial<MusicProfile>) => {
    const next = { ...latest.current, ...patch }; latest.current = next; setProfile(next);
    writes.current = writes.current.then(() => AsyncStorage.setItem(KEY, JSON.stringify(next))).catch(() => { if (alive.current) notice.current('个人资料尚未保存，请检查设备空间。'); });
  }, []);
  const saveMix = useCallback((tracks: Track[], stamp?: RecommendationFingerprint) => change({ mix: tracks.slice(0, 30), generatedAt: Date.now(), recommendationStamp: stamp }), [change]);
  const editProfile = () => { if (!ready) return; setName(profile.name); setImage(profile.avatar); setError(''); setModal('profile'); };
  const addArtist = useCallback(() => { if (!ready) return; setEditing(null); setName(''); setImage(''); setError(''); setFound([]); setModal('artist'); }, [ready]);
  const editArtist = (artist: FollowedArtist) => { setEditing(profile.artists.some(a => a.id === artist.id) ? artist : null); setName(artist.name); setImage(artist.image); setError(''); setModal('artist'); };
  const removeArtist = (id: string) => change({ artists: latest.current.artists.filter(a => a.id !== id) });
  const choosePicture = async () => { setPicking(true); try { const next = await pickPlaylistCover(); if (next) setImage(next); } catch (e) { setError(e instanceof Error ? e.message : '图片读取失败'); } finally { setPicking(false); } };
  const close = () => { request.current?.abort(); setFinding(false); setModal(null); };
  const findArtists = async () => {
    const platforms = Object.keys(source.definitions);
    if (!platforms.length || !name.trim()) return;
    request.current?.abort(); const controller = new AbortController(); request.current = controller; setFinding(true); setError(''); setFound([]);
    try {
      const result = await searchAvailableCatalog(name, platforms, { signal: controller.signal, fetchImpl: sourceFetch });
      if (controller.signal.aborted) return;
      const names = new Map<string, { name: string; image: string }>();
      result.tracks.forEach(t => artistNames(t.artist).forEach(n => { if (artistKey(n).includes(artistKey(name)) && !names.has(artistKey(n))) names.set(artistKey(n), { name: n, image: t.artwork || '' }); }));
      setFound([...names.values()].slice(0, 12));
      if (!names.size) setError('没有匹配的歌手，可以直接填写名字并添加图片。');
    } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '歌手查找失败，可以直接添加。'); }
    finally { if (request.current === controller && !controller.signal.aborted) setFinding(false); }
  };
  const save = () => {
    if (!name.trim()) { setError(modal === 'profile' ? '请输入昵称。' : '请输入歌手名字。'); return; }
    if (modal === 'profile') change({ name: name.trim(), avatar: image });
    else {
      const duplicate = latest.current.artists.find(a => artistKey(a.name) === artistKey(name) && a.id !== editing?.id);
      if (duplicate) { setError('这位歌手已经在音乐库里了。'); return; }
      if (!editing && latest.current.artists.length >= 100) { setError('最多可添加 100 位歌手。'); return; }
      const artist: FollowedArtist = { id: editing?.id || `artist-${newId()}`, name: name.trim(), image, addedAt: editing?.addedAt || Date.now() };
      change({ artists: editing ? latest.current.artists.map(a => a.id === artist.id ? artist : a) : [...latest.current.artists, artist] });
      lib.setNotice(editing ? '艺人资料已更新' : `已添加 ${artist.name}`);
    }
    close();
  };
  const suggestions = [...new Set(lib.tracks.flatMap(t => artistNames(t.artist)))].filter(n => !profile.artists.some(a => artistKey(a.name) === artistKey(n))).slice(0, 12);
  return <Context.Provider value={{ profile, ready, editProfile, addArtist, editArtist, removeArtist, saveMix }}>{children}<MusicThemeProvider>
    <Sheet visible={modal !== null} title={modal === 'profile' ? '个人资料' : editing ? '编辑艺人' : '添加艺人'} onClose={close}>
      <View style={{ alignItems: 'center', gap: 12 }}><Pressable accessibilityRole="button" accessibilityLabel={modal === 'profile' ? '更换头像图片' : '添加歌手图片'} onPress={() => void choosePicture()} disabled={picking} style={{ alignItems: 'center', gap: 10, padding: 6 }}>{image ? <Cover name={image} size={96} style={{ borderRadius: 48 }} /> : <View style={{ width: 96, height: 96, borderRadius: 48, backgroundColor: '#333333', alignItems: 'center', justifyContent: 'center' }}><UserRound size={40} color="#AAAAAA" /></View>}<View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><ImagePlus size={17} color="#FFFFFF" /><Label style={{ color: '#FFFFFF' }}>{picking ? '正在处理图片…' : modal === 'profile' ? '更换头像' : '添加图片'}</Label></View></Pressable>{!!image && <Button variant="ghost" onPress={() => setImage('')}>移除图片</Button>}</View>
      <Field label={modal === 'profile' ? '昵称' : '歌手名字'} accessibilityLabel={modal === 'profile' ? '个人昵称' : '歌手名字'} value={name} onChangeText={value => { request.current?.abort(); setFinding(false); setFound([]); setName(value); }} maxLength={modal === 'profile' ? 40 : 100} placeholder={modal === 'profile' ? '怎么称呼你？' : '例如：张国荣'} onSubmitEditing={save} />
      {modal === 'artist' && !editing && source.status === 'ready' && <><Button icon={Search} loading={finding} variant="secondary" disabled={!name.trim()} onPress={() => void findArtists()}>查找歌手</Button>{found.map(a => <Pressable key={a.name} accessibilityRole="button" accessibilityLabel={`选择搜索到的歌手 ${a.name}`} onPress={() => { setName(a.name); if (a.image) setImage(a.image); setFound([]); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 }}>{!!a.image && <Cover name={a.image} size={44} style={{ borderRadius: 22 }} />}<Label style={{ color: '#FFFFFF', fontSize: 16, flex: 1 }}>{a.name}</Label><Plus size={20} color="#FFFFFF" /></Pressable>)}</>}
      {modal === 'artist' && !editing && !!suggestions.length && <View style={{ gap: 10 }}><Label style={{ color: '#A7A7A7', fontSize: 13 }}>音乐库里的歌手</Label><View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>{suggestions.map(n => <Pressable key={n} accessibilityRole="button" accessibilityLabel={`选择歌手 ${n}`} onPress={() => { setName(n); setImage(lib.tracks.find(t => artistNames(t.artist).includes(n))?.cover || ''); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, padding: 10, backgroundColor: '#303030', borderRadius: 24 }}><Plus size={14} color="#FFFFFF" /><Label style={{ color: '#FFFFFF', fontSize: 13 }}>{n}</Label></Pressable>)}</View></View>}
      {!!error && <Label accessibilityRole="alert" style={{ color: '#FFFFFF' }}>{error}</Label>}
      <Button icon={Check} disabled={picking} onPress={save}>{modal === 'profile' || editing ? '保存' : '添加艺人'}</Button>
      {modal === 'profile' && <><Button icon={Plus} variant="secondary" onPress={addArtist}>添加歌手</Button><Button variant="ghost" onPress={() => { close(); player.openPlayer(); }}>打开播放器</Button></>}
      {editing && modal === 'artist' && <Button variant="ghost" onPress={() => { removeArtist(editing.id); setModal(null); lib.setNotice('已从音乐库移除艺人'); }}>移除艺人</Button>}
    </Sheet>
  </MusicThemeProvider></Context.Provider>;
}
