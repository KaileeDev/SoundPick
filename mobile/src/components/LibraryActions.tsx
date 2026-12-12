import { MusicThemeProvider, useTheme } from '../state/ThemeContext';
import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Check, Download, ImagePlus, Link, Plus, Trash2, Upload } from 'lucide-react-native';
import { useLibrary } from '../state/LibraryContext';
import { deleteLocalAudio, exportBackup, newId, pickBackup, pickPlaylistCover } from '../lib/files';
import { AudioImportProgress, importAudioBatch } from '../lib/audio-files';
import { AudioImportDialog } from './AudioImportDialog';
import { useOffline } from '../state/OfflineContext';
import { isAudioURL, Playlist, Track } from '../lib/model';
import { Button, Cover, Field, Label, Sheet } from './ui';
import { artwork } from '../data/catalog';
import { fetchPlaylistImport, importSummary, parsePlaylistImport, PlaylistImport } from '../lib/playlist-import';
import { libraryBackup, playlistBackup } from '../lib/library-management';
import { sourceFetch } from '../lib/source-http';
import { usePlayer } from '../state/PlayerContext';

type ActionContext = { more: (track: Track) => void; create: () => void; edit: (p: Playlist) => void; add: (track: Track) => void; addMany: (tracks: Track[]) => void; remove: (tracks: Track[]) => void; importPlaylist: () => void; exportPlaylist: (playlist: Playlist) => void; importMusic: () => void; importBackup: () => void; exportLibrary: () => void; addURL: () => void; busy: boolean };
const Actions = createContext<ActionContext | null>(null);

export function LibraryActions({ children }: React.PropsWithChildren) {
  const { colors, ui } = useTheme();
  const library = useLibrary(), player = usePlayer(), offline = useOffline();
  const libraryRef = useRef(library); useLayoutEffect(() => { libraryRef.current = library; });
  const [audioProgress, setAudioProgress] = useState<AudioImportProgress>({ total: 0, completed: 0, current: '', items: [], canceled: false });
  const [modal, setModal] = useState<'create' | 'edit' | 'add' | 'url' | 'delete' | 'remove' | 'import' | 'preview' | 'track-menu' | 'import-audio' | null>(null);
  const [name, setName] = useState(''), [description, setDescription] = useState(''), [cover, setCover] = useState('coast');
  const [url, setURL] = useState(''), [artist, setArtist] = useState('');
  const [track, setTrack] = useState<Track | null>(null), [editing, setEditing] = useState<Playlist | null>(null);
  const [chosen, setChosen] = useState<Track[]>([]), [deleteFiles, setDeleteFiles] = useState(false);
  const [plan, setPlan] = useState<PlaylistImport | null>(null), [importURL, setImportURL] = useState(''), [progress, setProgress] = useState(0);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const close = () => { request.current?.abort(); setModal(null); setError(''); };
  const startImport = () => { setPlan(null); setImportURL(''); setError(''); setProgress(0); setModal('import'); };
  const readBackup = async () => {
    const controller = new AbortController(); request.current = controller; setBusy(true); setError('');
    try { const text = await pickBackup(); if (text && !controller.signal.aborted) { setPlan(parsePlaylistImport(text)); setModal('preview'); } }
    catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '备份读取失败。'); } finally { setBusy(false); }
  };
  const readLink = async () => {
    const controller = new AbortController(); request.current = controller; setBusy(true); setError(''); setProgress(0);
    try { const result = await fetchPlaylistImport(importURL, { signal: controller.signal, fetchImpl: sourceFetch, onProgress: setProgress }); if (!controller.signal.aborted) { setPlan(result); setModal('preview'); } }
    catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '歌单读取失败。'); } finally { setBusy(false); }
  };
  const create = () => { setName(''); setDescription(''); setCover('coast'); setError(''); setTrack(null); setChosen([]); setModal('create'); };
  const edit = (p: Playlist) => { setEditing(p); setName(p.name); setDescription(p.description); setCover(p.cover); setError(''); setModal('edit'); };
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { library.setNotice(e instanceof Error ? e.message : '操作失败，请重试。'); } finally { setBusy(false); } };
  const importMusic = () => {
    if (busy) return;
    const controller = new AbortController(); request.current = controller; setBusy(true);
    void importAudioBatch({ signal: controller.signal, knownTrack: id => libraryRef.current.tracks.find(t => t.id === id), onTrack: track => libraryRef.current.addTracks([track]), onProgress: value => { setAudioProgress(value); setModal('import-audio'); } }).catch(e => libraryRef.current.setNotice(e instanceof Error ? e.message : '音乐导入未完成，可重新选择文件。')).finally(() => setBusy(false));
  };
  const actions: ActionContext = {
    create, edit, busy,
    more: t => { setTrack(t); setError(''); setModal('track-menu'); },
    add: t => { if (t.source === 'custom') library.ensureTrack(t); setChosen([t]); setTrack(t); setModal('add'); },
    addMany: tracks => { setChosen(tracks); setTrack(null); setError(''); setModal('add'); },
    remove: tracks => { setChosen(tracks); setDeleteFiles(false); setError(''); setModal('remove'); },
    importPlaylist: startImport,
    exportPlaylist: p => void run(async () => { await exportBackup(playlistBackup(library.library, p.id), p.name); library.setNotice('这份歌单已导出'); }),
    addURL: () => { setName(''); setArtist(''); setURL(''); setError(''); setModal('url'); },
    importMusic,
    importBackup: startImport,
    exportLibrary: () => void run(async () => { await exportBackup(libraryBackup(library.library)); library.setNotice('歌单备份已导出'); }),
  };
  const submit = () => {
    try {
      if (!name.trim()) throw new Error(modal === 'url' ? '请输入歌曲名称。' : '给歌单起个名字吧。');
      if (modal === 'url') {
        if (!isAudioURL(url.trim())) throw new Error('请输入以 HTTPS 开头的音频直链。');
        library.addTracks([{ id: `url-${newId()}`, title: name.trim(), artist: artist.trim() || '未知艺术家', album: '在线音乐', source: 'url', url: url.trim(), duration: 0, cover: 'mountain' }]);
      } else if (modal === 'edit' && editing) {
        library.savePlaylistDetails(editing, { name: name.trim(), description: description.trim(), cover });
      } else library.createPlaylist(name, description, cover, chosen.length && modal === 'create' ? chosen.map(t => t.id) : track ? [track.id] : []);
      close();
    } catch (e) { setError((e as Error).message); }
  };
  return <Actions.Provider value={actions}>{children}<MusicThemeProvider>
    <AudioImportDialog visible={modal === 'import-audio'} progress={audioProgress} busy={busy} onCancel={() => request.current?.abort()} onClose={close} />
    <Sheet visible={modal === 'create' || modal === 'edit'} title={modal === 'edit' ? '编辑歌单' : '新建歌单'} onClose={close}>
      <Field label="歌单名称" placeholder="给喜欢的音乐，起个名字" value={name} onChangeText={setName} maxLength={60} autoFocus />
      <Field label="歌单简介（选填）" placeholder="记录这份歌单的心情" value={description} onChangeText={setDescription} maxLength={180} multiline />
      <View style={{ gap: 12 }}><Label style={{ fontSize: 14 }}>选一张封面</Label><View style={[ui.row, { gap: 12, flexWrap: 'wrap' }]}><Cover name={cover} size={72} label="当前歌单封面" /><Button icon={ImagePlus} variant="secondary" loading={busy} onPress={() => { setBusy(true); void pickPlaylistCover().then(value => { if (value) setCover(value); }).catch(e => setError(e instanceof Error ? e.message : '封面读取失败')).finally(() => setBusy(false)); }}>上传自定义封面</Button></View><View style={[ui.row, { gap: 10, flexWrap: 'wrap' }]}>{Object.keys(artwork).map(key => <Pressable key={key} accessibilityRole="button" accessibilityLabel={`选择${key}封面`} accessibilityState={{ selected: cover === key }} onPress={() => setCover(key)} style={{ borderWidth: 2, borderColor: cover === key ? colors.blue : 'transparent', borderRadius: 12, padding: 2 }}><Cover name={key} size={52} />{cover === key && <View style={{ position: 'absolute', right: 0, bottom: 0, backgroundColor: colors.blue, borderRadius: 10, padding: 2 }}><Check size={12} color={colors.onBlue} /></View>}</Pressable>)}</View></View>
      {!!error && <Label style={{ color: colors.red }}>{error}</Label>}
      <Button onPress={submit} disabled={busy}>{modal === 'edit' ? '保存修改' : '创建歌单'}</Button>
      {modal === 'edit' && <Button variant="ghost" icon={Trash2} onPress={() => setModal('delete')}>删除歌单</Button>}
    </Sheet>
    <Sheet visible={modal === 'delete'} title="删除这份歌单？" onClose={close}><Label>「{editing?.name}」将从已同步的设备中移除，歌曲仍会保留在音乐库。</Label><Button onPress={() => { if (editing) library.deletePlaylist(editing.id); close(); library.setNotice('歌单已删除'); }} style={{ backgroundColor: colors.redLight, borderColor: colors.red }}>确认删除</Button><Button variant="ghost" onPress={() => setModal('edit')}>保留歌单</Button></Sheet>
    <Sheet visible={modal === 'add'} title={chosen.length > 1 ? `添加 ${chosen.length} 首到歌单` : "添加到歌单"} onClose={close}>
      {track && <View style={[ui.row, { gap: 12, paddingBottom: 8 }]}><Cover track={track} size={48} /><View><Label style={{ fontWeight: '600' }}>{track.title}</Label><Label style={ui.muted}>{track.artist}</Label></View></View>}
      {library.playlists.map(p => <Pressable key={p.id} accessibilityRole="button" accessibilityLabel={`加入${p.name}`} onPress={() => { try { library.addManyToPlaylist(p.id, chosen.map(t => t.id)); close(); } catch (e) { setError(e instanceof Error ? e.message : '添加失败'); } }} style={({ pressed }) => [ui.row, { gap: 12, minHeight: 64, opacity: pressed ? .5 : 1 }]}><Cover name={p.cover} size={48} /><View style={ui.flex}><Label>{p.name}</Label><Label style={ui.muted}>{p.trackIds.length} 首音乐</Label></View>{chosen.length > 0 && chosen.every(t => p.trackIds.includes(t.id)) ? <Check size={20} color={colors.blue} /> : <Plus size={20} color={colors.muted} />}</Pressable>)}
      {!!error && <Label style={{ color: colors.red }}>{error}</Label>}
      <Button variant="secondary" icon={Plus} onPress={() => { setName(''); setDescription(''); setCover('coast'); setTrack(null); setModal('create'); }}>新建歌单</Button>
    </Sheet>
    <Sheet visible={modal === 'remove'} title={`从音乐库删除 ${chosen.length} 首？`} onClose={close}>
      <Label>歌曲会从音乐库、喜欢和所有歌单中移除，并同步到已连接设备。可撤销本次删除。</Label>
      {chosen.some(t => t.source === 'local') && <Pressable accessibilityRole="checkbox" accessibilityLabel="同时删除此设备的音频副本" aria-checked={deleteFiles} accessibilityState={{ checked: deleteFiles }} onPress={() => setDeleteFiles(!deleteFiles)} style={[ui.row, { gap: 12, minHeight: 56 }]}><View style={{ width: 24, height: 24, borderWidth: 1, borderColor: colors.blue, borderRadius: 6, backgroundColor: deleteFiles ? colors.blue : colors.bg }}>{deleteFiles && <Check size={22} color={colors.onBlue} />}</View><View style={ui.flex}><Label>同时删除此设备的音频副本</Label><Label style={ui.muted}>副本删除后无法撤销；你原来选择的文件不受影响。</Label></View></Pressable>}
      {!!error && <Label style={{ color: colors.red }}>{error}</Label>}
      <Button icon={Trash2} loading={busy} style={{ backgroundColor: colors.redLight, borderColor: colors.red }} onPress={() => {
        setBusy(true); void (async () => {
          if (chosen.some(t => t.id === player.current.id)) player.cancel();
          library.removeTracks(chosen.map(t => t.id));
          if (deleteFiles) { const result = await deleteLocalAudio(chosen.filter(t => t.source === 'local').map(t => t.id)); library.setNotice(result.failed ? `歌曲已删除，${result.failed} 份设备副本删除失败，可重新导入后重试。` : '歌曲和设备音频副本已删除；撤销仅恢复歌曲信息。'); }
          close();
        })().catch(e => setError(e instanceof Error ? e.message : '删除未完成')).finally(() => setBusy(false));
      }}>确认从音乐库删除</Button><Button variant="ghost" onPress={close}>保留音乐</Button>
    </Sheet>
    <Sheet visible={modal === 'import'} title="导入歌单" onClose={close}>
      <Label style={ui.muted}>支持拾音 JSON（兼容旧版音心乐）、洛雪 .lxmc 压缩备份及 JSON。先预览，再合并到音乐库。</Label>
      <Button icon={Upload} variant="secondary" onPress={() => void readBackup()} loading={busy}>选择备份文件</Button>
      <View style={ui.divider} />
      <Field label="公开歌单链接" value={importURL} onChangeText={setImportURL} placeholder="https://music.163.com/#/playlist?id=…" autoCapitalize="none" maxLength={2048} />
      <Label style={ui.muted}>支持网易云、酷我、QQ 的完整公开歌单地址。私人歌单请使用备份文件导入。</Label>
      {!!progress && <Label style={ui.muted}>已读取 {progress} 首…</Label>}
      {!!error && <Label style={{ color: colors.red }}>{error}</Label>}
      <Button icon={Link} disabled={!importURL.trim()} loading={busy} onPress={() => void readLink()}>读取歌单</Button>
      {busy && <Button variant="ghost" onPress={() => { request.current?.abort(); }}>取消读取</Button>}
    </Sheet>
    <Sheet visible={modal === 'preview'} title="确认导入歌单" onClose={close}>
      {plan && <><Label>{plan.format} · {plan.playlists.length} 份歌单 · {plan.total} 条歌曲</Label>
        <View style={{ backgroundColor: colors.canvas, borderRadius: 12, padding: 16, gap: 8 }}><Label>新增 {importSummary(plan, library.library).added} 首</Label><Label>重复 {importSummary(plan, library.library).duplicates} 首 · 失败 {plan.failed} 首</Label></View>
        {plan.warnings.map(w => <Label key={w} style={ui.muted}>{w}</Label>)}
        <Label style={ui.muted}>保留已有歌曲资料，合并同来源歌单；曾删除的歌单会恢复为新歌单。备份中的旧删除标记不会删除现有音乐。音源脚本和音频文件需在本机另外导入。</Label>
        {!!error && <Label style={{ color: colors.red }}>{error}</Label>}
        <Button icon={Download} onPress={() => { try { library.importPlan(plan); close(); } catch (e) { setError(e instanceof Error ? e.message : '导入失败，原数据未改变。'); } }}>合并导入</Button><Button variant="ghost" onPress={close}>取消导入</Button>
      </>}
    </Sheet>
    <Sheet visible={modal === 'track-menu'} title={track?.title || '歌曲操作'} onClose={close}>
      {track && <><Label style={ui.muted}>{track.artist} · {track.album}</Label><Button onPress={() => { void player.playTrack(track); close(); }}>立即播放</Button><Button variant="secondary" onPress={() => { player.addToQueue(track, 'next'); close(); }}>下一首播放</Button><Button variant="secondary" onPress={() => { player.addToQueue(track, 'end'); close(); }}>加入播放队列</Button>{['url', 'custom'].includes(track.source) && <Button variant="secondary" icon={Download} onPress={() => { close(); if (offline.byId.get(track.id)?.exists) offline.show('files'); else offline.enqueue(track); }}>{offline.byId.get(track.id)?.exists ? '查看离线副本' : '保存离线副本'}</Button>}{track.source === 'local' && <Button variant="ghost" onPress={() => { close(); offline.show('files'); }}>管理本机文件</Button>}<Button variant="ghost" icon={Plus} onPress={() => actions.add(track)}>添加到歌单</Button>{library.tracks.some(t => t.id === track.id) && <Button variant="ghost" icon={Trash2} onPress={() => actions.remove([track])}>从音乐库删除</Button>}</>}
    </Sheet>
    <Sheet visible={modal === 'url'} title="添加在线音乐" onClose={close}>
      <Label style={ui.muted}>添加可以直接播放的 MP3、M4A 或其他音频地址。歌曲信息与链接会随音乐库同步。</Label>
      <Field label="歌曲名称" placeholder="输入歌曲名称" value={name} onChangeText={setName} maxLength={120} />
      <Field label="艺术家（选填）" placeholder="输入艺术家" value={artist} onChangeText={setArtist} maxLength={80} />
      <Field label="音频链接" placeholder="https://example.com/music.mp3" value={url} onChangeText={setURL} autoCapitalize="none" autoCorrect={false} keyboardType="url" maxLength={2000} />
      {!!error && <Label style={{ color: colors.red }}>{error}</Label>}<Button icon={Link} onPress={submit}>添加到音乐库</Button>
    </Sheet>
  </MusicThemeProvider></Actions.Provider>;
}
export function useActions() { const a = useContext(Actions); if (!a) throw new Error('Missing LibraryActions'); return a; }
