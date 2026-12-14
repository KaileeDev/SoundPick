import React, { useCallback, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SourceSession, SourceSessionHandle } from '../components/source-runtime/SourceSession';
import { mergeSourceArchive } from '../lib/source-archive';
import { pickSourceArchive, pickSource, readSources, SourceStore, writeSources } from '../lib/source-storage';
import { SOURCE_COUNT_LIMIT, selectSourceQuality, SourceDefinitions, SourceScript, SourceStatus } from '../lib/sources';
import { downloadSource } from '../lib/source-download';
import { decodeChecks, safeSourceMessage, SourceCheck, SourceStage } from '../lib/source-diagnostics';
import { Track } from '../lib/model';
import { ResolvedTrackCache, resolvedTrackKey, chooseRefreshingURL } from '../lib/resolved-track-cache';
import { automaticPlaybackPlatforms, PreferredPlaybackCatalog } from '../lib/preferred-playback';
import type { SourcePlatform } from '../lib/catalog-search';
import { sourceFetch } from '../lib/source-http';
import { Context as SourceContext, type ResolvedTrack, type Update } from './source-context-value';
export { useSources, type ResolvedTrack } from './source-context-value';

type WarmRequest = {
  originalKey: string; identity: object; ticket: number; controller: AbortController;
  platform?: SourcePlatform; match: Promise<Track>; media?: { key: string; url: Promise<string> };
};
function warmKey(sourceId: string, track: Track, quality: string) {
  return resolvedTrackKey(sourceId, track, quality) + '|' + track.duration + '|' + (track.platformSelection ?? 'auto');
}

const CHECKS_KEY = 'yinxinle.source-checks.v1';
export function SourcesProvider({ children }: React.PropsWithChildren) {
  const [store, setStore] = useState<SourceStore>({ scripts: [], activeId: null, quality: '320k' });
  const latest = useRef(store), lock = useRef(false), mounted = useRef(true), session = useRef<SourceSessionHandle>(null);
  const resolvedCache = useRef(new ResolvedTrackCache());
  const preferredCatalog = useRef(new PreferredPlaybackCatalog());
  const warming = useRef<WarmRequest | null>(null);
  const cancelResolve = useCallback((next?: Track) => {
    const pending = warming.current, cache = resolvedCache.current;
    const { activeId, quality } = latest.current;
    // Preserve only an exact handoff. A different source, quality or recording
    // must still supersede all older foreground and speculative work.
    if (pending && next?.source === 'custom' && activeId && pending.identity === session.current?.identity
      && cache.isCurrent(pending.ticket) && pending.originalKey === warmKey(activeId, next, quality)) return;
    warming.current = null;
    pending?.controller.abort();
    cache.cancel();
    session.current?.cancel();
  }, []);
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [revision, setRevision] = useState(0);
  const [status, setStatus] = useState<SourceStatus>('off'), [error, setError] = useState(''), [update, setUpdate] = useState('');
  const [definitions, setDefinitions] = useState<SourceDefinitions>({});
  const [checks, setChecks] = useState<SourceCheck[]>([]), checksRef = useRef<SourceCheck[]>([]), checkWrites = useRef(Promise.resolve());
  const [pendingUpdate, setPendingUpdate] = useState<Update | null>(null);
  const active = store.scripts.find(s => s.id === store.activeId);
  useEffect(() => {
    let current = true;
    mounted.current = true;
    // Effect replay keeps the same provider and worker. Hydrate only on first mount.
    if (!ready) void Promise.all([readSources(), AsyncStorage.getItem(CHECKS_KEY).catch(() => null)]).then(([data, raw]) => {
      if (!current) return;
      latest.current = data; setStore(data); checksRef.current = decodeChecks(raw); setChecks(checksRef.current);
      setStatus(data.activeId ? 'loading' : 'off'); setReady(true);
    }, () => { if (current) { setError('已保存的音源无法读取，请重新导入。音乐库未受影响。'); setReady(true); } });
    return () => { current = false; mounted.current = false; };
  }, [ready]);
  const reportCheck = useCallback((sourceId: string, stage: SourceStage, ok: boolean, message: string, platform?: string) => {
    if (!mounted.current) return;
    const item: SourceCheck = { sourceId, stage, ok, at: Date.now(), message: safeSourceMessage(message), ...(platform ? { platform } : {}) };
    checksRef.current = [...checksRef.current.filter(c => !(c.sourceId === sourceId && c.stage === stage && c.platform === platform)), item].slice(-60);
    setChecks(checksRef.current);
    const text = JSON.stringify(checksRef.current);
    checkWrites.current = checkWrites.current.then(() => AsyncStorage.setItem(CHECKS_KEY, text)).catch(() => { if (mounted.current) setError('音源诊断记录未保存，请检查设备空间。'); });
  }, []);
  const change = useCallback(async (edit: (store: SourceStore) => Promise<SourceStore | null> | SourceStore | null, restart: boolean): Promise<boolean> => {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setError('');
    try {
      const next = await edit(latest.current); if (!next) return false;
      await writeSources(next);
      if (restart || next.activeId !== latest.current.activeId || next.quality !== latest.current.quality) {
        cancelResolve();
        resolvedCache.current.clear();
      }
      latest.current = next; setStore(next);
      if (restart) { setDefinitions({}); setUpdate(''); setStatus(next.activeId ? 'loading' : 'off'); setRevision(r => r + 1); }
      return true;
    } catch (e) { setError(safeSourceMessage(e)); return false; }
    finally { lock.current = false; setBusy(false); }
  }, [cancelResolve]);
  const insert = (data: SourceStore, script: SourceScript): SourceStore => {
    const exists = data.scripts.some(s => s.id === script.id);
    if (!exists && data.scripts.length >= SOURCE_COUNT_LIMIT) throw new Error('最多保存 ' + SOURCE_COUNT_LIMIT + ' 个音源，请先移除不需要的音源。');
    return { ...data, scripts: exists ? data.scripts.map(s => s.id === script.id ? { ...s, originURL: script.originURL || s.originURL } : s) : [...data.scripts, script], activeId: script.id };
  };
  const importArchive = useCallback(async () => {
    let message = '';
    const saved = await change(async data => {
      const bytes = await pickSourceArchive();
      if (!bytes) return null;
      const result = mergeSourceArchive(data.scripts, bytes);
      message = '新增 ' + result.added + ' 个，跳过重复 ' + result.duplicates + ' 个，无效 ' + result.invalid + ' 个。当前音源未变。';
      return { ...data, scripts: result.scripts };
    }, false);
    return saved ? message : '';
  }, [change]);
  const importFile = useCallback(async () => { await change(async data => { const script = await pickSource(); return script ? insert(data, script) : null; }, true); }, [change]);
  const importURL = useCallback((url: string) => change(async data => insert(data, await downloadSource(url)), true), [change]);
  const enable = useCallback(async (id: string | null) => { await change(data => {
    if (id && !data.scripts.some(s => s.id === id)) throw new Error('音源不存在，请重新导入。');
    return { ...data, activeId: id };
  }, true); }, [change]);
  const remove = useCallback(async (id: string) => { await change(data => {
    const previous = { ...data.previous }; delete previous[id];
    return { ...data, previous, scripts: data.scripts.filter(s => s.id !== id), activeId: data.activeId === id ? null : data.activeId };
  }, latest.current.activeId === id); }, [change]);
  const setQuality = useCallback(async (quality: string) => { await change(data => ({ ...data, quality }), false); }, [change]);
  const checkUpdate = useCallback(async (id: string, url: string) => {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setError(''); setUpdate(''); setPendingUpdate(null);
    try {
      const previous = latest.current.scripts.find(s => s.id === id); if (!previous) throw new Error('音源已移除。');
      const next = await downloadSource(url);
      if (next.id === id) {
        const data = { ...latest.current, scripts: latest.current.scripts.map(s => s.id === id ? { ...s, originURL: next.originURL } : s) };
        await writeSources(data); latest.current = data; setStore(data); setUpdate('检查完成，文件内容与当前版本一致。');
      } else setPendingUpdate({ previous, next });
      return true;
    } catch (e) { setError(safeSourceMessage(e)); return false; }
    finally { lock.current = false; setBusy(false); }
  }, []);
  const dismissUpdate = useCallback(() => { setPendingUpdate(null); setUpdate(''); }, []);
  const applyUpdate = useCallback(async () => {
    if (!pendingUpdate) return false;
    const { previous: old, next } = pendingUpdate;
    const ok = await change(data => {
      if (!data.scripts.some(s => s.id === old.id)) throw new Error('原音源已移除，请重新导入。');
      const previous = { ...data.previous }; delete previous[old.id]; previous[next.id] = old;
      return { ...data, previous, scripts: [...data.scripts.filter(s => s.id !== old.id && s.id !== next.id), next], activeId: next.id };
    }, true);
    if (ok) setPendingUpdate(null); return ok;
  }, [change, pendingUpdate]);
  const rollback = useCallback(async (id: string) => { await change(data => {
    const old = data.previous?.[id]; if (!old) throw new Error('没有可恢复的旧版本。');
    const previous = { ...data.previous }; delete previous[id];
    return { ...data, previous, scripts: [...data.scripts.filter(s => s.id !== id && s.id !== old.id), old], activeId: old.id };
  }, true); }, [change]);
  const retry = useCallback(() => { if (lock.current || !latest.current.activeId) return; resolvedCache.current.clear(); setError(''); setUpdate(''); setStatus('loading'); setDefinitions({}); setRevision(r => r + 1); }, []);
  const onReady = useCallback((sources: SourceDefinitions) => {
    setDefinitions(sources); setStatus('ready');
    if (latest.current.activeId) reportCheck(latest.current.activeId, 'init', true, '脚本已完成初始化。歌曲解析和实际播放需要分别验证。');
  }, [reportCheck]);
  const onFailure = useCallback((message: string, stage: 'init' | 'resolve' = 'init') => {
    resolvedCache.current.clear();
    setStatus('error'); setError(safeSourceMessage(message)); setDefinitions({});
    if (latest.current.activeId) reportCheck(latest.current.activeId, stage, false, message);
  }, [reportCheck]);
  const resolveTrackDetails = useCallback(async (track: Track): Promise<ResolvedTrack> => {
    if (!active) throw new Error('请先在「设置 → 自定义音源」导入并启用洛雪 .js 音源。');
    if (status !== 'ready' || !session.current) throw new Error(status === 'loading' ? '音源正在初始化，请稍后再试。' : '音源未就绪，请在设置中查看原因并重新启用。');
    const definition = track.platform && definitions[track.platform];
    if (!definition || !track.musicInfo) throw new Error('音源或歌曲平台信息尚未就绪。');
    const quality = selectSourceQuality(definition.qualitys, store.quality, track.musicInfo);
    const cache = resolvedCache.current, key = resolvedTrackKey(active.id, track, quality);
    const runtime = session.current, pending = warming.current;
    const shared = pending && pending.identity === runtime.identity && cache.isCurrent(pending.ticket)
      && pending.media?.key === key ? pending.media.url : undefined;
    const ticket = cache.begin(), cached = cache.get(key);
    if (shared) warming.current = null;
    if (cached && !shared) {
      // Cache hits must still supersede an older exclusive playback resolution.
      runtime.cancel();
      return { url: cached, quality, sourceId: active.id, sourceName: active.name, platform: track.platform! };
    }
    try {
      // A refresh is already in flight because the old URL is about to expire.
      // Prefer that result. On failure only fall back to an unexpired hit, and
      // never extend its original expiry or accept a canceled request.
      const { url, refreshed } = shared && cached
        ? await chooseRefreshingURL(shared, () => cache.isCurrent(ticket) ? cache.get(key) : undefined)
        : { url: await (shared ?? runtime.resolve(track, store.quality)), refreshed: true };
      if (!mounted.current || !cache.isCurrent(ticket) || session.current?.identity !== runtime.identity || latest.current.activeId !== active.id || latest.current.quality !== store.quality) throw new Error('播放请求已取消或音源已切换');
      if (refreshed) cache.set(key, track.id, url, ticket);
      reportCheck(active.id, 'resolve', true, `已解析「${track.title}」的播放地址，等待实际播放。`, track.platform);
      return { url, quality, sourceId: active.id, sourceName: active.name, platform: track.platform! };
    } catch (e) {
      if (!(e instanceof Error && /已取消|已切换/.test(e.message))) reportCheck(active.id, 'resolve', false, safeSourceMessage(e), track.platform);
      throw e;
    }
  }, [active, status, definitions, store.quality, reportCheck]);
  const resolveTrack = useCallback(async (track: Track) => (await resolveTrackDetails(track)).url, [resolveTrackDetails]);
  const matchPlaybackTrack = useCallback((track: Track, platform: SourcePlatform, signal?: AbortSignal) => {
    const pending = warming.current;
    if (active && !signal?.aborted && pending?.platform === platform && pending.identity === session.current?.identity
      && resolvedCache.current.isCurrent(pending.ticket) && pending.originalKey === warmKey(active.id, track, store.quality)) {
      return pending.match;
    }
    return preferredCatalog.current.match(track, platform, { signal, fetchImpl: sourceFetch });
  }, [active, store.quality]);
  const invalidateResolvedTrack = useCallback((track: Track) => resolvedCache.current.invalidate(track.id), []);
  const prefetchTrack = useCallback((track: Track, minimumLifetime = 0, prepared?: (track: Track, media: ResolvedTrack) => void) => {
    const runtime = session.current;
    if (!active || status !== 'ready' || !runtime || warming.current) return;
    const cache = resolvedCache.current, ticket = cache.ticket();
    const platform = automaticPlaybackPlatforms(track, Object.keys(definitions))[0];
    const controller = new AbortController();
    const request: WarmRequest = {
      originalKey: warmKey(active.id, track, store.quality), identity: runtime.identity, ticket, controller, platform,
      match: platform ? preferredCatalog.current.match(track, platform, { signal: controller.signal, fetchImpl: sourceFetch }) : Promise.resolve(track),
    };
    warming.current = request;
    // Resolve just one upcoming URL. The foreground can join either phase.
    const valid = () => mounted.current && session.current?.identity === runtime.identity && cache.isCurrent(ticket)
      && latest.current.activeId === active.id && latest.current.quality === store.quality;
    void request.match.then(async preferred => {
      if (!valid()) return;
      const definition = preferred.platform && definitions[preferred.platform];
      if (!definition || !preferred.musicInfo) return;
      const quality = selectSourceQuality(definition.qualitys, store.quality, preferred.musicInfo);
      const key = resolvedTrackKey(active.id, preferred, quality);
      let url = cache.get(key, minimumLifetime);
      if (!url) {
        request.media = { key, url: runtime.resolve(preferred, store.quality, false) };
        url = await request.media.url;
        if (!valid()) return;
        cache.set(key, preferred.id, url, ticket);
      }
      prepared?.(preferred, { url, quality, sourceId: active.id, sourceName: active.name, platform: preferred.platform! });
    }).catch(() => { /* A speculative miss must not interrupt the current song. */ }).finally(() => {
      if (warming.current === request) warming.current = null;
    });
  }, [active, status, definitions, store.quality]);
  const resolveDownload = useCallback(async (track: Track): Promise<ResolvedTrack> => {
    const definition = track.platform && definitions[track.platform];
    if (!active || status !== 'ready' || !session.current || !definition || !track.musicInfo) throw new Error('请先启用支持此平台的音源，再重试下载。');
    const quality = selectSourceQuality(definition.qualitys, store.quality, track.musicInfo);
    return { url: await session.current.resolve(track, store.quality, false), quality, sourceId: active.id, sourceName: active.name, platform: track.platform! };
  }, [active, status, definitions, store.quality]);
  return <SourceContext.Provider value={{ scripts: store.scripts, active, status, definitions, error, update, busy, ready, quality: store.quality, checks, pendingUpdate, previous: store.previous || {}, importArchive, importFile, importURL, checkUpdate, applyUpdate, dismissUpdate, rollback, enable, remove, retry, setQuality, resolveTrack, resolveTrackDetails, matchPlaybackTrack, invalidateResolvedTrack, prefetchTrack, resolveDownload, reportCheck, cancelResolve }}>
    {children}
    {ready && active && status !== 'error' && <SourceSession key={`${active.id}:${revision}`} ref={session} script={active} onReady={onReady} onFailure={onFailure} onUpdate={setUpdate} />}
  </SourceContext.Provider>;
}
