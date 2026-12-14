import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { initialLibrary } from '../data/catalog';
import { addTrackToPlaylist, isId, Library, migrateLibrary, mergeRecords, parseBackup, PlaybackCheckpoint, Playlist, selectLibrary, SyncRecord, toggleFavoriteInLibrary, Track, writeRecord, writeRecords } from '../lib/model';
import { newId } from '../lib/files';
import { automaticSyncEnabled, defaultSync, exchange, pendingRecords, recordDigest, SyncConfig, SyncSession, validateSyncURL } from '../lib/sync';

import { LIBRARY_KEY, loadLibrary, libraryEncoder } from '../lib/library-storage';
import { LibraryUndo, removeLibraryTracks, removePlaylistTracks, reorderPlaylist, undoLibraryChange, updatePlaylistDetails } from '../lib/library-management';
import { applyPlaylistImport, importSummary, PlaylistImport } from '../lib/playlist-import';

const META_KEY = 'yinxinle.sync-status.v2', CONFIG_KEY = 'yinxinle.sync.v1', TOKEN_KEY = 'yinxinle-sync-key';
type Context = ReturnType<typeof useLibraryState>;
const LibraryContext = createContext<Context | null>(null);

function useLibraryState() {
  const [library, setLibrary] = useState<Library>(initialLibrary);
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState('');
  const [undoAction, setUndoAction] = useState<LibraryUndo | null>(null);
  const [storageError, setStorageError] = useState('');
  const [migrationBackup, setMigrationBackup] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState<Record<string, string>>({});
  const ackRef = useRef<Record<string, string>>({});
  const [rawRecoveryBackup, setRawRecoveryBackup] = useState<string | null>(null);
  const [syncConfig, setSyncConfig] = useState<SyncConfig>(defaultSync);
  const [syncStatus, setSyncStatus] = useState<'off' | 'pending' | 'syncing' | 'success' | 'error'>('off');
  const [syncError, setSyncError] = useState('');
  const [lastSync, setLastSync] = useState<number | null>(null);
  const [deviceId, setDeviceId] = useState('');
  const latest = useRef(library);
  const configRef = useRef(syncConfig);
  const session = useRef(new SyncSession());
  const [encodeLibrary] = useState(libraryEncoder);
  const persistChain = useRef(Promise.resolve());
  const configWriteChain = useRef(Promise.resolve());
  const canPersist = useRef(false);
  const mounted = useRef(false);

  // The ref is updated synchronously, so two taps before a render see each other's edits.
  const commit = useCallback((change: (current: Library) => Library) => {
    const next = change(latest.current);
    if (next !== latest.current) { latest.current = next; setLibrary(next); }
    return next;
  }, []);
  const updateConfig = useCallback((next: SyncConfig) => { configRef.current = next; setSyncConfig(next); }, []);

  useEffect(() => {
    let alive = true;
    const currentSession = session.current;
    mounted.current = true;
    (async () => {
      const [saved, config, savedDevice, secret, metadata] = await Promise.allSettled([
        loadLibrary(AsyncStorage, initialLibrary), AsyncStorage.getItem(CONFIG_KEY), AsyncStorage.getItem('yinxinle.device'),
        Promise.resolve().then(() => Platform.OS === 'web' ? sessionStorage.getItem(TOKEN_KEY) : SecureStore.getItemAsync(TOKEN_KEY)),
        AsyncStorage.getItem(META_KEY),
      ]);
      if (!alive) return;
      if (saved.status === 'fulfilled') {
        commit(() => saved.value.library); setMigrationBackup(saved.value.backup); canPersist.current = true;
      } else {
        setRawRecoveryBackup(await AsyncStorage.getItem(LIBRARY_KEY).catch(() => null));
        setStorageError('本地音乐库读取或升级未完成，原数据已保留。请导出原始数据后重试，当前修改不会覆盖原文件。');
      }
      const id = savedDevice.status === 'fulfilled' && isId(savedDevice.value) ? savedDevice.value : `device-${newId()}`;
      setDeviceId(id);
      if (savedDevice.status !== 'fulfilled' || savedDevice.value !== id) {
        await AsyncStorage.setItem('yinxinle.device', id).catch(() => { if (alive) setNotice('设备标识暂时无法保存，请检查存储权限。'); });
      }
      if (!alive) return;
      if (config.status === 'fulfilled' && config.value) {
        try {
          const savedConfig = JSON.parse(config.value);
          const key = secret.status === 'fulfilled' ? secret.value ?? '' : '';
          const url = typeof savedConfig?.url === 'string' && savedConfig.url ? validateSyncURL(savedConfig.url) : '';
          updateConfig({ url, key, enabled: savedConfig?.enabled === true && key.length >= 16 && !!url, autoSync: savedConfig?.autoSync !== false, sharePlayback: savedConfig?.sharePlayback === true });
          if (metadata.status === 'fulfilled' && metadata.value) {
            const meta = JSON.parse(metadata.value);
            if (meta.url === url) {
              const ack = meta.acknowledged && typeof meta.acknowledged === 'object' && !Array.isArray(meta.acknowledged) ? Object.fromEntries(Object.entries(meta.acknowledged).filter(([id, value]) => isId(id) && typeof value === 'string' && /^[a-f0-9]{64}$/.test(value))) as Record<string, string> : {};
              ackRef.current = ack; setAcknowledged(ack);
              setLastSync(Number.isSafeInteger(meta.lastSync) ? meta.lastSync : null);
              setSyncError(typeof meta.error === 'string' ? meta.error.slice(0, 500) : '');
              setSyncStatus(meta.error ? 'error' : meta.lastSync ? 'success' : 'off');
            }
          }
        } catch { setNotice('同步设置无法读取，请重新填写；本地音乐库不受影响。'); }
      }
    })().catch(() => {
      if (alive) setStorageError('本地初始化未完成，原数据已保留。请重新打开应用。');
    }).finally(() => { if (alive) setReady(true); });
    return () => { alive = false; mounted.current = false; currentSession.invalidate(); };
  }, [commit, updateConfig]);

  useEffect(() => {
    if (!ready || !canPersist.current) return;
    const text = encodeLibrary(library);
    persistChain.current = persistChain.current.then(() => AsyncStorage.setItem(LIBRARY_KEY, text)).then(() => {
      if (mounted.current) setStorageError('');
    }).catch(() => { if (mounted.current) setStorageError('保存失败，当前修改尚未保存。请检查设备可用空间并导出备份。'); });
  }, [library, ready, encodeLibrary]);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 4500); return () => clearTimeout(timer); }, [notice]);

  const mutate = useCallback((kind: SyncRecord['kind'], id: string, data: Record<string, unknown>, deleted = false) => {
    commit(current => writeRecord(current, kind, id, data, deleted, Date.now(), deviceId || 'local'));
  }, [commit, deviceId]);
  const selected = useMemo(() => selectLibrary(library.records), [library.records]);
  const createPlaylist = useCallback((name: string, description = '', cover = 'coast', trackIds: string[] = []) => {
    const playlist: Playlist = { id: `list-${newId()}`, name: name.trim(), description: description.trim(), cover, trackIds: [...new Set(trackIds)] };
    if (!playlist.name) throw new Error('给歌单起个名字吧。');
    mutate('playlist', playlist.id, { ...playlist }); setNotice('歌单已创建'); return playlist;
  }, [mutate]);
  const savePlaylistDetails = useCallback((original: Playlist, edited: Pick<Playlist, 'name' | 'description' | 'cover'>) => {
    commit(current => updatePlaylistDetails(current, original, edited, Date.now(), deviceId || 'local'));
    setNotice('歌单已更新');
  }, [commit, deviceId]);
  const addToPlaylist = useCallback((playlistId: string, trackId: string) => {
    const playlist = selectLibrary(latest.current.records).playlists.find(item => item.id === playlistId);
    if (!playlist) return;
    if (playlist.trackIds.includes(trackId)) { setNotice('这首歌已经在歌单里了'); return; }
    commit(current => addTrackToPlaylist(current, playlistId, trackId, Date.now(), deviceId || 'local'));
    setNotice(`已加入「${playlist.name}」`);
  }, [commit, deviceId]);
  const toggleFavorite = useCallback((trackId: string) => { commit(current => toggleFavoriteInLibrary(current, trackId)); }, [commit]);
  const addTracks = useCallback((tracks: Track[]) => {
    const now = Date.now();
    commit(current => writeRecords(current, tracks.map(track => ({ kind: 'track', id: track.id, data: { ...track } })), now));
    if (tracks.length) setNotice(`已添加 ${tracks.length} 首音乐`);
  }, [commit]);
  const ensureTrack = useCallback((track: Track) => {
    const saved = latest.current.records.find(record => record.id === `track:${track.id}` && !record.deleted);
    if (!saved) addTracks([track]);
    else if (track.platformSelection === 'manual' && saved.data.platformSelection !== 'manual') {
      mutate('track', track.id, { ...saved.data, platformSelection: 'manual' });
    }
  }, [addTracks, mutate]);
  const addManyToPlaylist = useCallback((playlistId: string, trackIds: string[]) => {
    const playlist = selectLibrary(latest.current.records).playlists.find(item => item.id === playlistId);
    if (!playlist) throw new Error('这份歌单已不存在。');
    const ids = [...new Set([...playlist.trackIds, ...trackIds])];
    commit(current => writeRecord(current, 'playlist', playlistId, { ...playlist, trackIds: ids }, false, Date.now(), deviceId || 'local'));
    setNotice(`已加入 ${ids.length - playlist.trackIds.length} 首，跳过 ${trackIds.length - (ids.length - playlist.trackIds.length)} 首重复歌曲`);
  }, [commit, deviceId]);
  const removeTracks = useCallback((ids: string[]) => {
    const result = removeLibraryTracks(latest.current, ids, Date.now(), deviceId || 'local');
    commit(() => result.library); setUndoAction(result.undo); setNotice(result.undo.label);
  }, [commit, deviceId]);
  const removeFromPlaylist = useCallback((playlistId: string, ids: string[]) => {
    const result = removePlaylistTracks(latest.current, playlistId, ids, Date.now(), deviceId || 'local');
    commit(() => result.library); setUndoAction(result.undo); setNotice(result.undo.label);
  }, [commit, deviceId]);
  const deletePlaylist = useCallback((playlistId: string) => {
    const playlist = selectLibrary(latest.current.records).playlists.find(item => item.id === playlistId);
    if (!playlist) return;
    commit(current => writeRecord(current, 'playlist', playlistId, {}, true, Date.now(), deviceId || 'local'));
    setUndoAction({ label: `已删除「${playlist.name}」`, tracks: [], memberships: [], playlist }); setNotice('歌单已删除');
  }, [commit, deviceId]);
  const moveTrack = useCallback((playlistId: string, trackId: string, toIndex: number) => {
    commit(current => reorderPlaylist(current, playlistId, trackId, toIndex, Date.now(), deviceId || 'local'));
  }, [commit, deviceId]);
  const undo = useCallback(() => {
    if (!undoAction) return;
    commit(current => undoLibraryChange(current, undoAction, `list-${newId()}`, Date.now(), deviceId || 'local'));
    setUndoAction(null); setNotice('已撤销删除');
  }, [commit, deviceId, undoAction]);
  const importPlan = useCallback((plan: PlaylistImport) => {
    const summary = importSummary(plan, latest.current);
    commit(current => applyPlaylistImport(current, plan, Date.now(), deviceId || 'local'));
    setNotice(`导入完成：新增 ${summary.added} 首，重复 ${summary.duplicates} 首，失败 ${summary.failed} 首`);
    return summary;
  }, [commit, deviceId]);
  const recordPlay = useCallback((id: string) => {
    if (isId(id)) commit(current => current.history[0] === id ? current : { ...current, history: [id, ...current.history.filter(item => item !== id)].slice(0, 100) });
  }, [commit]);

  const syncNow = useCallback(async () => {
    const config = configRef.current;
    if (!deviceId || !config.enabled || !mounted.current) return;
    if (!canPersist.current) { setSyncStatus('error'); setSyncError('本地音乐库尚未恢复，已暂停同步以保留原数据。'); return; }
    const ticket = session.current.begin();
    if (!ticket) return;
    setSyncStatus('syncing'); setSyncError('');
    try {
      const remote = await exchange(config, deviceId, pendingRecords(latest.current.records, ackRef.current, deviceId), ticket.controller.signal);
      if (!session.current.isCurrent(ticket) || !mounted.current) return;
      const next = commit(current => {
        const merged = mergeRecords(current.records, remote);
        return JSON.stringify(merged) === JSON.stringify(current.records) ? current : { ...current, records: merged };
      });
      const at = Date.now(), ack = Object.fromEntries(remote.map(record => [record.id, recordDigest(record)]));
      // Acknowledge only after the merged state and sync receipt are durable locally.
      const save = persistChain.current.then(() => AsyncStorage.setItem(LIBRARY_KEY, JSON.stringify(next)));
      persistChain.current = save.catch(() => undefined); await save;
      const receipt = configWriteChain.current.then(async () => {
        if (session.current.isCurrent(ticket)) await AsyncStorage.setItem(META_KEY, JSON.stringify({ url: config.url, lastSync: at, acknowledged: ack, error: '' }));
      });
      configWriteChain.current = receipt.catch(() => undefined); await receipt;
      if (!session.current.isCurrent(ticket) || !mounted.current) return;
      ackRef.current = ack; setAcknowledged(ack); setLastSync(at); setSyncStatus('success');
    } catch (error) {
      if (session.current.isCurrent(ticket) && mounted.current) {
        const message = error instanceof Error ? error.message : '无法连接同步服务，请检查地址和网络。';
        setSyncStatus('error'); setSyncError(message);
        const receipt = configWriteChain.current.then(async () => {
          if (!session.current.isCurrent(ticket)) return;
          const previous = await AsyncStorage.getItem(META_KEY).catch(() => null);
          let meta = {}; try { meta = previous ? JSON.parse(previous) : {}; } catch { /* Keep failure recoverable. */ }
          if (session.current.isCurrent(ticket)) await AsyncStorage.setItem(META_KEY, JSON.stringify({ ...meta, url: config.url, acknowledged: ackRef.current, error: message }));
        });
        configWriteChain.current = receipt.catch(() => undefined); await receipt.catch(() => undefined);
      }
    } finally { session.current.finish(ticket); }
  }, [commit, deviceId]);

  const saveSync = useCallback(async (config: SyncConfig) => {
    const next: SyncConfig = { ...config, url: validateSyncURL(config.url), key: config.key.trim(), enabled: true, autoSync: config.autoSync !== false, sharePlayback: config.sharePlayback === true };
    if (next.key.length < 16 || next.key.length > 1024) throw new Error('同步密钥需要 16–1024 个字符。');
    if (configRef.current.sharePlayback && !next.sharePlayback && deviceId) {
      commit(current => writeRecord(current, 'playback', deviceId, {}, true));
    }
    const changedSpace = next.url !== configRef.current.url || next.key !== configRef.current.key;
    const generation = session.current.invalidate();
    updateConfig({ ...next, enabled: false });
    setSyncStatus('off'); setSyncError('');
    if (changedSpace) { setLastSync(null); ackRef.current = {}; setAcknowledged({}); }
    const save = configWriteChain.current.then(async () => {
      if (Platform.OS === 'web') sessionStorage.setItem(TOKEN_KEY, next.key);
      else await SecureStore.setItemAsync(TOKEN_KEY, next.key);
      await AsyncStorage.setItem(CONFIG_KEY, JSON.stringify({ url: next.url, enabled: true, autoSync: next.autoSync, sharePlayback: next.sharePlayback }));
      if (changedSpace) await AsyncStorage.removeItem(META_KEY);
    });
    configWriteChain.current = save.catch(() => undefined);
    try { await save; }
    catch { throw new Error('同步设置未能保存，请检查设备存储权限后重试。'); }
    if (session.current.generation !== generation || !mounted.current) return;
    updateConfig(next);
    await syncNow();
  }, [syncNow, updateConfig, commit, deviceId]);

  const disconnect = useCallback(async () => {
    session.current.invalidate();
    const next = { ...configRef.current, enabled: false, key: '' };
    updateConfig(next); setSyncStatus('off'); setSyncError(''); setLastSync(null);
    const clear = configWriteChain.current.then(async () => {
      if (Platform.OS === 'web') sessionStorage.removeItem(TOKEN_KEY);
      else await SecureStore.deleteItemAsync(TOKEN_KEY);
      await AsyncStorage.setItem(CONFIG_KEY, JSON.stringify({ url: next.url, enabled: false, autoSync: next.autoSync, sharePlayback: next.sharePlayback }));
    });
    configWriteChain.current = clear.catch(() => undefined);
    await clear;
  }, [updateConfig]);

  useEffect(() => {
    if (!ready || !automaticSyncEnabled(syncConfig)) return;
    const timer = setTimeout(() => void syncNow(), 1500);
    return () => clearTimeout(timer);
  }, [library.records, ready, syncConfig, syncNow]);
  useEffect(() => {
    if (!ready || !automaticSyncEnabled(syncConfig)) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const schedule = (active: boolean) => {
      clearInterval(timer);
      if (active) timer = setInterval(() => {
        if (Platform.OS === 'web' || AppState.currentState === 'active') void syncNow();
      }, 30_000);
    };
    schedule(Platform.OS === 'web' || AppState.currentState === 'active');
    const sub = AppState.addEventListener('change', state => {
      if (Platform.OS !== 'web') schedule(state === 'active');
      if (state === 'active') void syncNow();
    });
    return () => { clearInterval(timer); sub.remove(); };
  }, [ready, syncConfig, syncNow]);

  const importRecords = useCallback((text: string) => {
    const records = migrateLibrary({ version: 1, records: parseBackup(text), history: [] }).records;
    commit(current => ({ ...current, records: mergeRecords(current.records, records) }));
    setNotice(canPersist.current ? '歌单备份已合并' : '备份已载入本次会话；原损坏数据仍保留，请导出当前音乐库后恢复设备存储。');
  }, [commit]);
  const pendingCount = useMemo(() => pendingRecords(library.records, acknowledged, deviceId).length, [library.records, acknowledged, deviceId]);
  const visibleSyncStatus = !syncConfig.enabled ? 'off' : syncStatus === 'syncing' || syncStatus === 'error' ? syncStatus : pendingCount ? 'pending' : syncStatus;
  const publishPlayback = useCallback((checkpoint: Omit<PlaybackCheckpoint, 'deviceId' | 'updatedAt'>) => {
    if (!configRef.current.sharePlayback || !configRef.current.enabled || !deviceId || !canPersist.current) return;
    if (!selectLibrary(latest.current.records).tracks.some(track => track.id === checkpoint.trackId)) return;
    try { commit(current => writeRecord(current, 'playback', deviceId, { ...checkpoint, deviceId })); } catch { /* Invalid or overlong checkpoints must not interrupt playback. */ }
  }, [commit, deviceId]);
  const remotePlayback = useMemo(() => selected.playback.filter(item => item.deviceId !== deviceId).sort((a, b) => b.updatedAt - a.updatedAt), [selected.playback, deviceId]);
  return { ...selected, undoAction, undo, dismissUndo: () => setUndoAction(null), deletePlaylist, removeTracks, removeFromPlaylist, moveTrack, addManyToPlaylist, importPlan, migrationBackup, deviceId, pendingCount, sharePlayback: syncConfig.sharePlayback === true, remotePlayback, publishPlayback, library, ready, notice, setNotice, storageError, rawRecoveryBackup, createPlaylist, savePlaylistDetails, addToPlaylist, toggleFavorite, addTracks, ensureTrack, recordPlay, importRecords, syncConfig, saveSync, disconnect, syncStatus: visibleSyncStatus, syncError, lastSync, syncNow };
}

export function LibraryProvider({ children }: React.PropsWithChildren) { const state = useLibraryState(); return <LibraryContext.Provider value={state}>{children}</LibraryContext.Provider>; }
export function useLibrary() { const context = useContext(LibraryContext); if (!context) throw new Error('Missing LibraryProvider'); return context; }
