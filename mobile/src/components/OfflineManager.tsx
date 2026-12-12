import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Platform, Pressable, View } from 'react-native';
import { Check, Download, FileAudio, FolderDown, HardDrive, Pause, Play, RefreshCw, Trash2, X } from 'lucide-react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AudioInventoryEntry, audioBytesLabel } from '../lib/offline-state';
import { localTrackMetadata } from '../lib/audio-files';
import { exportAudioCopy } from '../lib/audio-export';
import { Track } from '../lib/model';
import { DownloadJob } from '../lib/download-queue';
import { useOffline, useDownloads } from '../state/OfflineContext';
import { useLibrary } from '../state/LibraryContext';
import { usePlayer } from '../state/PlayerContext';
import { useTheme } from '../state/ThemeContext';
import { Button, Cover, Empty, Field, IconButton, Label, Sheet } from './ui';
import { useActions } from './LibraryActions';

export function LocalAudioStatus({ track }: { track: Track }) {
  const offline = useOffline(), { colors } = useTheme(), item = offline.byId.get(track.id);
  if (track.source !== 'local' && !item) return null;
  const known = offline.inventory.ready && !offline.inventory.error;
  return <Label style={{ fontSize: 11, color: known ? item?.exists ? colors.green : colors.red : colors.muted }}>{known ? item?.exists ? item.kind === 'download' ? '已离线' : '本机可用' : track.source === 'local' ? '文件缺失 · 重新导入' : '离线文件缺失' : '本机状态待检查'}</Label>;
}
export function OfflineSection() {
  const offline = useOffline(), { colors, ui } = useTheme();
  const imports = offline.inventory.entries.filter(e => e.kind === 'import').reduce((n, e) => n + e.bytes, 0), downloads = offline.inventory.entries.filter(e => e.kind === 'download').reduce((n, e) => n + e.bytes, 0);
  return <View style={{ gap: 12, marginVertical: 26 }}><Label accessibilityRole="header" style={ui.sectionTitle}>本地音乐与离线</Label><Label style={ui.muted}>导入副本 {audioBytesLabel(imports)} · 下载副本 {audioBytesLabel(downloads)}</Label><View style={[ui.row, { flexWrap: 'wrap', gap: 10 }]}><Button icon={HardDrive} variant="secondary" onPress={() => offline.show('files')}>管理本机文件</Button><Button icon={Download} variant="ghost" onPress={() => offline.show('downloads')}>下载队列</Button></View><Label style={{ fontSize: 12, color: colors.muted }}>音频保存在此设备；清理下载缓存会保留导入的音乐和你的原文件。</Label></View>;
}
type AudioExport = { exportingId: string; onExport: (entry: AudioInventoryEntry, title: string) => void };
function ExportButton({ entry, title, exportingId, onExport }: AudioExport & { entry?: AudioInventoryEntry; title: string }) {
  if (Platform.OS !== 'android' || !entry?.exists) return null;
  return <Button variant="ghost" icon={FolderDown} loading={exportingId === entry.id} disabled={!!exportingId} onPress={() => onExport(entry, title)}>导出音频文件</Button>;
}
function DownloadRow({ job, ...exportAction }: AudioExport & { job: DownloadJob }) {
  const offline = useOffline(), { colors, ui } = useTheme();
  const entry = offline.inventory.error ? undefined : offline.byId.get(job.id);
  const exists = entry?.exists;
  const missing = job.state === 'completed' && offline.inventory.ready && !offline.inventory.error && !exists;
  const text = missing ? '离线文件缺失，可重新下载' : { queued: '等待下载', downloading: job.received ? `已接收 ${audioBytesLabel(job.received)}${job.total ? ` / ${audioBytesLabel(job.total)}` : ''}` : '正在解析或连接…', paused: '已暂停 · 继续时从头下载', failed: '下载失败', completed: !offline.inventory.ready || offline.inventory.error ? '已完成 · 本机状态待检查' : '已完成 · 本机可用' }[job.state];
  return <View testID={`download-${job.id}`} style={{ paddingVertical: 16, borderBottomWidth: 1, borderColor: colors.line, gap: 10 }}><View style={[ui.row, { gap: 12 }]}><Cover track={job.track} size={48} /><View style={ui.flex}><Label style={{ fontSize: 15, fontWeight: '600' }}>{job.track.title}</Label><Label style={{ fontSize: 12, color: missing || job.state === 'failed' ? colors.red : colors.muted }}>{text}</Label></View></View>
    {job.state === 'downloading' && <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: job.total || 1, now: job.received, text: job.total ? `${Math.floor(job.received / job.total * 100)}%` : '下载中，文件大小未知' }} style={{ height: 4, backgroundColor: colors.line, borderRadius: 3 }}>{job.total > 0 && <View style={{ height: 4, width: `${Math.min(100, job.received / job.total * 100)}%`, backgroundColor: colors.blue, borderRadius: 3 }} />}</View>}
    {!!job.error && <Label accessibilityRole="alert" style={{ fontSize: 13, color: colors.red }}>{job.error}</Label>}
    <View style={[ui.row, { gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }]}>{['queued', 'downloading'].includes(job.state) ? <IconButton icon={Pause} label={`暂停下载 ${job.track.title}`} onPress={() => offline.queue.pause(job.id)} /> : missing || job.state !== 'completed' ? <Button variant="secondary" icon={RefreshCw} onPress={() => offline.queue.retry(job.id)}>{job.state === 'paused' ? '继续下载' : '重试下载'}</Button> : <>{Platform.OS === 'android' && exists ? <ExportButton entry={entry} title={job.track.title} {...exportAction} /> : <Check size={19} color={colors.green} />}</>}<IconButton icon={X} label={`移除下载记录 ${job.track.title}`} onPress={() => offline.queue.remove(job.id)} /></View>
  </View>;
}
function DownloadsPanel(exportAction: AudioExport) {
  const offline = useOffline(), downloads = useDownloads(), { ui, colors } = useTheme();
  return <FlatList testID="download-queue" data={downloads.jobs} keyExtractor={j => j.id} initialNumToRender={12} style={{ flex: 1 }} contentContainerStyle={{ padding: 20, width: '100%', maxWidth: 1000, alignSelf: 'center' }} renderItem={({ item }) => <DownloadRow job={item} {...exportAction} />} ListHeaderComponent={<View style={{ gap: 12, marginBottom: 12 }}><Label style={ui.muted}>保存完成后可断网播放。下载在应用运行时进行；暂停或重开后从头继续，移除记录会保留已保存的副本。</Label>{!!downloads.error && <><Label accessibilityRole="alert" style={{ color: colors.red }}>{downloads.error}</Label><Button variant="secondary" onPress={() => void offline.queue.init()}>重试读取下载队列</Button></>}{!downloads.ready && <ActivityIndicator color={colors.blue} />}</View>} ListEmptyComponent={<Empty title="下载队列是空的" subtitle="在在线曲目的更多菜单中选择「保存离线副本」。保存完成后就能断网播放。" />} />;
}
export function OfflineManager() {
  const offline = useOffline(), library = useLibrary(), player = usePlayer(), actions = useActions(), { colors, ui, reduceMotion } = useTheme();
  const tab = offline.initialTab;
  const [query, setQuery] = useState(''), [selected, setSelected] = useState<AudioInventoryEntry[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [readingId, setReadingId] = useState(''), libraryRef = useRef(library);
  const [exportingId, setExportingId] = useState(''), exportInFlight = useRef(false);
  const [exportResult, setExportResult] = useState<{ text: string; error?: boolean } | null>(null);
  const [tagResult, setTagResult] = useState<{ id: string; text: string; error?: boolean } | null>(null);
  useLayoutEffect(() => { libraryRef.current = library; });
  const pendingImport = useRef(false);
  const runImport = () => { if (pendingImport.current) { pendingImport.current = false; actions.importMusic(); } };
  useEffect(() => { if (!offline.visible && Platform.OS !== 'ios') runImport(); });
  const trackMap = useMemo(() => new Map(library.tracks.map(t => [t.id, t])), [library.tracks]);
  const visibleEntries = useMemo(() => offline.inventory.entries.filter(e => `${trackMap.get(e.id)?.title || e.name} ${e.name}`.toLowerCase().includes(query.trim().toLowerCase())), [offline.inventory.entries, trackMap, query]);
  const imports = offline.inventory.entries.filter(e => e.kind === 'import').reduce((n, e) => n + e.bytes, 0), downloads = offline.inventory.entries.filter(e => e.kind === 'download').reduce((n, e) => n + e.bytes, 0), missing = offline.inventory.entries.filter(e => !e.exists && !e.orphan).length;
  const importAgain = () => { if (Platform.OS === 'web') { offline.hide(); actions.importMusic(); } else { pendingImport.current = true; offline.hide(); } };
  const onExport: AudioExport['onExport'] = (entry, title) => {
    if (exportInFlight.current) return;
    exportInFlight.current = true;
    setExportingId(entry.id);
    setExportResult(null);
    void exportAudioCopy(entry, title)
      .then(name => { if (name) setExportResult({ text: `已导出「${name}」。可在文件管理器中打开所选文件夹。` }); })
      .catch(() => setExportResult({ text: '导出失败。请检查离线文件是否完整，并选择可写入的文件夹。', error: true }))
      .finally(() => { exportInFlight.current = false; setExportingId(''); });
  };
  const exportAction = { exportingId, onExport };
  const choose = (entries: AudioInventoryEntry[]) => { setError(''); setSelected(entries); };
  const readTags = (track: Track) => {
    setReadingId(track.id); setTagResult(null);
    void localTrackMetadata(track).then(({ update, message }) => { const current = libraryRef.current.tracks.find(t => t.id === track.id); if (!current) return; if (Object.entries(update).some(([key, value]) => current[key as keyof Track] !== value)) libraryRef.current.addTracks([{ ...current, ...update }]); setTagResult({ id: track.id, text: message }); libraryRef.current.setNotice(message); }).catch(e => { const text = e instanceof Error ? e.message : '标签读取失败，现有信息保留。'; setTagResult({ id: track.id, text, error: true }); libraryRef.current.setNotice(text); void offline.refresh(); }).finally(() => setReadingId(''));
  };
  return <Modal supportedOrientations={['portrait', 'portrait-upside-down', 'landscape', 'landscape-left', 'landscape-right']} visible={offline.visible} animationType={reduceMotion ? 'none' : 'fade'} onRequestClose={offline.hide} onDismiss={runImport}><SafeAreaProvider><SafeAreaView testID="offline-manager" style={{ flex: 1, backgroundColor: colors.bg }}>
    <View style={[ui.row, { padding: 12, gap: 12, borderBottomWidth: 1, borderColor: colors.line }]}><HardDrive size={24} color={colors.blue} /><Label accessibilityRole="header" style={[ui.flex, { fontWeight: '600', fontSize: 20 }]}>本地音乐与离线</Label><IconButton icon={RefreshCw} label="重新检查本机文件" onPress={() => void offline.refresh()} /><IconButton icon={X} label="关闭离线管理" onPress={offline.hide} /></View>
    <View accessibilityRole="tablist" style={[ui.row, { padding: 12, gap: 12 }]}>{([{ id: 'files', title: '本机文件' }, { id: 'downloads', title: '下载队列' }] as const).map(item => <Pressable key={item.id} accessibilityRole="tab" accessibilityLabel={item.title} accessibilityState={{ selected: tab === item.id }} aria-selected={tab === item.id} onPress={() => offline.show(item.id)} style={{ flex: 1, minHeight: 48, justifyContent: 'center', alignItems: 'center', padding: 10, backgroundColor: tab === item.id ? colors.blueLight : colors.canvas, borderRadius: 16 }}><Label style={{ color: tab === item.id ? colors.blue : colors.muted, fontSize: 14 }}>{item.title}</Label></Pressable>)}</View>
    {Platform.OS === 'android' && <Label style={{ paddingHorizontal: 20, paddingVertical: 8, color: colors.muted }}>下载的音乐保存在拾音里。要在文件管理器中使用，请点「导出音频文件」并选择文件夹。设铃声可选内部存储的 Ringtones 文件夹。</Label>}
    {exportResult && <Label accessibilityLiveRegion="polite" accessibilityRole={exportResult.error ? 'alert' : undefined} style={{ paddingHorizontal: 20, paddingBottom: 8, color: exportResult.error ? colors.red : colors.green }}>{exportResult.text}</Label>}
    {tab === 'downloads' ? <DownloadsPanel {...exportAction} /> : <FlatList testID="offline-files" data={visibleEntries} keyExtractor={e => e.id} initialNumToRender={12} style={{ flex: 1 }} contentContainerStyle={{ padding: 20, maxWidth: 1000, width: '100%', alignSelf: 'center' }}
      ListHeaderComponent={<View style={{ gap: 14, marginBottom: 16 }}><Label style={{ fontWeight: '600' }}>音频副本占用 {audioBytesLabel(imports + downloads)}</Label><Label style={ui.muted}>导入 {audioBytesLabel(imports)} · 下载 {audioBytesLabel(downloads)} · 缺失 {missing} 首</Label>{offline.inventory.available !== undefined && <Label style={ui.muted}>{Platform.OS === 'web' ? '浏览器预计可用' : '设备可用'} {audioBytesLabel(offline.inventory.available)}</Label>}
        <View style={[ui.row, { gap: 10, flexWrap: 'wrap' }]}><Button variant="secondary" icon={FileAudio} onPress={importAgain}>导入音乐</Button><Button variant="ghost" icon={Trash2} style={{ paddingHorizontal: 12 }} disabled={!downloads || !!offline.inventory.error} onPress={() => choose(offline.inventory.entries.filter(e => e.kind === 'download' && e.bytes > 0))}>清理下载缓存</Button></View><Label style={{ fontSize: 12, color: colors.muted }}>只管理应用副本；清理后保留歌曲资料和原始文件，缺失音频可重新导入。</Label><Field label="查找本机文件" value={query} onChangeText={setQuery} placeholder="歌曲或文件名" />
        {!!offline.inventory.error && <Label accessibilityRole="alert" style={{ color: colors.red }}>{offline.inventory.error}</Label>}{!offline.inventory.ready && <ActivityIndicator color={colors.blue} />}</View>}
      renderItem={({ item }) => { const track = trackMap.get(item.id); return <View testID={`offline-file-${item.id}`} style={{ paddingVertical: 16, gap: 8, borderBottomWidth: 1, borderColor: colors.line }}><View style={[ui.row, { gap: 12 }]}>{track ? <Cover track={track} size={48} /> : <Cover name="meadow" size={48} />}<View style={ui.flex}><Label style={{ fontWeight: '600', fontSize: 15 }}>{track?.title || item.name}</Label><Label style={{ fontSize: 12, color: item.exists ? colors.muted : colors.red }}>{item.exists ? `${item.kind === 'import' ? '导入副本' : '下载副本'} · ${audioBytesLabel(item.bytes)}${item.format ? ` · ${item.format}` : ''}` : '文件缺失或不完整'}{item.orphan ? ' · 未关联音乐库' : ''}</Label></View></View><Label style={{ fontSize: 12, color: colors.muted }}>文件：{item.name}</Label>{tagResult?.id === item.id && <Label accessibilityLiveRegion="polite" accessibilityRole={tagResult.error ? 'alert' : undefined} style={{ fontSize: 13, color: tagResult.error ? colors.red : colors.green }}>{tagResult.text}</Label>}<View style={[ui.row, { flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }]}>{!offline.inventory.error && <ExportButton entry={item} title={track?.title || item.name} {...exportAction} />}{item.exists && track && <IconButton icon={Play} label={`播放本机文件 ${track.title}`} onPress={() => { offline.hide(); void player.playTrack(track); }} />}{item.exists && track?.source === 'local' && <Button variant="ghost" icon={RefreshCw} loading={readingId === track.id} disabled={!!readingId} onPress={() => readTags(track)}>读取歌曲标签</Button>}{!item.exists && track?.source === 'local' ? <Button variant="secondary" onPress={importAgain}>重新导入</Button> : !item.exists && track ? <Button variant="secondary" onPress={() => offline.enqueue(track)}>重新下载</Button> : null}<IconButton icon={Trash2} label={`删除应用副本 ${track?.title || item.name}`} disabled={!!offline.inventory.error} onPress={() => choose([item])} /></View></View>; }}
      ListEmptyComponent={offline.inventory.ready && !offline.inventory.error ? <Empty title={query ? '没有匹配的本机文件' : '还没有保存的音频副本'} subtitle="可以批量导入设备音频，或从在线曲目的更多菜单保存离线副本。内置试听已随应用提供，不计入副本占用。" /> : undefined}
    />}
    <Sheet visible={selected.length > 0} title="删除这些应用副本？" onClose={() => { if (!busy) setSelected([]); }}><Label>{selected.length} 份 · {audioBytesLabel(selected.reduce((n, e) => n + e.bytes, 0))}</Label><Label style={ui.muted}>将清理 {selected.filter(e => e.kind === 'download').length} 份下载副本、{selected.filter(e => e.kind === 'import').length} 份导入副本。歌曲资料与歌单保留，原始文件保留；正在使用这些副本的播放会暂停。</Label>{!!error && <Label accessibilityRole="alert" style={{ color: colors.red }}>{error}</Label>}<Button loading={busy} icon={Trash2} onPress={() => { setBusy(true); setError(''); void offline.removeCopies(selected).then(result => { if (result.failed) setError(`${result.failed} 份副本清理未完成，请刷新后重试。`); else setSelected([]); }).catch(e => setError(e instanceof Error ? e.message : '清理失败，请重试。')).finally(() => setBusy(false)); }}>确认清理副本</Button><Button variant="ghost" disabled={busy} onPress={() => setSelected([])}>保留副本</Button></Sheet>
  </SafeAreaView></SafeAreaProvider></Modal>;
}
