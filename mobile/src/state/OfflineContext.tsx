import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetch as expoFetch } from 'expo/fetch';
import { AudioInventoryEntry } from '../lib/offline-state';
import { audioInventory, audioRevision, deviceStorage, removeAudioCopies, saveDownloadedAudio, subscribeAudioFiles } from '../lib/audio-files';
import { DownloadQueue } from '../lib/download-queue';
import { receiveAudio } from '../lib/audio-transfer';
import { Track } from '../lib/model';
import { useLibrary } from './LibraryContext';
import { usePlayer } from './PlayerContext';
import { useSources } from './SourcesContext';

type Inventory = { ready: boolean; error: string; entries: AudioInventoryEntry[]; available?: number; quota?: number; usage?: number };
type Offline = { inventory: Inventory; byId: Map<string, AudioInventoryEntry>; queue: DownloadQueue; visible: boolean; initialTab: 'files' | 'downloads'; show: (tab?: 'files' | 'downloads') => void; hide: () => void; refresh: () => Promise<void>; enqueue: (track: Track) => void; removeCopies: (entries: AudioInventoryEntry[]) => Promise<{ removed: number; failed: number }> };
const Context = createContext<Offline | null>(null);
export function OfflineProvider({ children }: React.PropsWithChildren) {
  const library = useLibrary(), player = usePlayer(), sources = useSources();
  const latest = useRef({ library, sources, player }), mounted = useRef(true), generation = useRef(0);
  useLayoutEffect(() => { latest.current = { library, sources, player }; });
  const [inventory, setInventory] = useState<Inventory>({ ready: false, error: '', entries: [] });
  const [visible, setVisible] = useState(false), [initialTab, setInitialTab] = useState<'files' | 'downloads'>('files');
  const [queue] = useState(() => new DownloadQueue({
    storage: AsyncStorage,
    resolve: async (track, signal) => {
      if (signal.aborted) throw new Error('下载已暂停');
      if (track.source === 'url' && track.url) return { url: track.url, sourceName: '音频直链' };
      return latest.current.sources.resolveDownload(track);
    },
    transfer: (url, signal, onProgress) => receiveAudio(url, { signal, onProgress, fetchImpl: Platform.OS === 'web' ? fetch : expoFetch as typeof fetch, preview: Platform.OS === 'web' && process.env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(window.location.hostname) }),
    save: async (track, bytes, mime, resolved, signal) => {
      if (!latest.current.library.tracks.some(t => t.id === track.id)) throw new Error('歌曲已从音乐库删除，未保存离线副本。');
      await saveDownloadedAudio(track, bytes, mime, resolved, signal);
    },
  }));
  const revision = useSyncExternalStore(subscribeAudioFiles, audioRevision, audioRevision);
  const trackIds = useMemo(() => library.tracks.map(t => t.id).join(','), [library.tracks]);
  const refresh = useCallback(async () => {
    const ticket = ++generation.current;
    try { const [entries, space] = await Promise.all([audioInventory(latest.current.library.tracks), deviceStorage().catch(() => ({}))]); if (mounted.current && ticket === generation.current) setInventory({ ready: true, error: '', entries, ...space }); }
    catch (error) { if (mounted.current && ticket === generation.current) setInventory(old => ({ ...old, ready: true, error: error instanceof Error ? error.message : '本机文件检查失败，请重试。' })); }
  }, []);
  useEffect(() => { mounted.current = true; void queue.init(); return () => { mounted.current = false; queue.dispose(); }; }, [queue]);
  useEffect(() => { void refresh(); }, [revision, trackIds, refresh]);
  useEffect(() => {
    const inspect = () => { void refresh(); }, listener = AppState.addEventListener('change', state => { if (state === 'active') inspect(); });
    if (Platform.OS === 'web') window.addEventListener('focus', inspect);
    return () => { listener.remove(); if (Platform.OS === 'web') window.removeEventListener('focus', inspect); };
  }, [refresh]);
  const show = useCallback((tab: 'files' | 'downloads' = 'files') => { latest.current.player.closeOverlay(); setInitialTab(tab); setVisible(true); void refresh(); }, [refresh]);
  const hide = useCallback(() => setVisible(false), []);
  const byId = useMemo(() => new Map(inventory.entries.map(e => [e.id, e])), [inventory.entries]);
  const enqueue = useCallback((track: Track) => {
    try {
      if (!['url', 'custom'].includes(track.source)) { latest.current.library.setNotice('这首音乐已保存在本机，无需下载。'); return; }
      latest.current.library.ensureTrack(track);
      const job = queue.getSnapshot().jobs.find(j => j.id === track.id);
      if (job) { if (['failed', 'paused', 'completed'].includes(job.state)) queue.retry(track.id); }
      else queue.enqueue(track);
      latest.current.library.setNotice('已加入下载队列'); show('downloads');
    } catch (error) { latest.current.library.setNotice(error instanceof Error ? error.message : '暂时无法加入下载队列。'); }
  }, [queue, show]);
  const removeCopies = useCallback(async (entries: AudioInventoryEntry[]) => {
    const ids = entries.map(e => e.id); ids.forEach(id => queue.pause(id)); latest.current.player.releaseAudio(ids);
    try {
      const result = await removeAudioCopies(entries); queue.invalidate(result.removedIds);
      latest.current.library.setNotice(result.failed ? `已清理 ${result.removed} 份，${result.failed} 份未完成，可重试。` : `已清理 ${result.removed} 份应用音频副本`); return result;
    } finally { await refresh(); }
  }, [queue, refresh]);
  const value = useMemo(() => ({ inventory, byId, queue, visible, initialTab, show, hide, refresh, enqueue, removeCopies }), [inventory, byId, queue, visible, initialTab, show, hide, refresh, enqueue, removeCopies]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useOffline() { const value = useContext(Context); if (!value) throw new Error('Missing OfflineProvider'); return value; }
export function useDownloads() { const { queue } = useOffline(); return useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot); }
