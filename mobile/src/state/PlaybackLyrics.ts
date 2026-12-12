import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Track } from '../lib/model';
import { fetchLyrics, LyricsDocument, LyricsRequestSession, normalizeLyricOffset, parseLrc } from '../lib/lyrics';
import { LyricsRepository, StoredLyrics } from '../lib/lyrics-store';
import { pickLocalLyrics } from '../lib/lyrics-files';
import { sourceFetch } from '../lib/source-http';

const repository = new LyricsRepository(AsyncStorage);
type LyricView = {
  key: string;
  phase: 'loading' | 'ready' | 'error';
  document?: LyricsDocument;
  offset: number;
  error: string;
  storageError: string;
  localName?: string;
  cached?: boolean;
};

export function usePlaybackLyrics(track: Track, preload: boolean) {
  const [visible, setVisible] = useState(false);
  const [view, setView] = useState<LyricView | null>(null);
  const [notice, setNotice] = useState<{ key: string; text: string } | null>(null);
  const [revision, setRevision] = useState(0);
  const session = useRef(new LyricsRequestSession());
  const latestTrack = useRef(track);
  const latestView = useRef(view);
  const force = useRef(false);
  const mounted = useRef(true);
  const enabled = visible || preload;

  useLayoutEffect(() => { latestTrack.current = track; latestView.current = view; });
  useEffect(() => {
    const activeSession = session.current;
    mounted.current = true;
    return () => { mounted.current = false; activeSession.cancel(); };
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const activeSession = session.current, ticket = activeSession.begin(), song = latestTrack.current;
    const refresh = force.current;
    force.current = false;
    const live = () => mounted.current && activeSession.isCurrent(ticket) && latestTrack.current.id === song.id;
    void (async () => {
      let saved: StoredLyrics = { offset: 0 }, storageError = '';
      try { saved = await repository.get(song.id); } catch (error) { storageError = error instanceof Error ? error.message : '歌词缓存暂不可用。'; }
      if (!live()) return;
      const base = { key: song.id, offset: saved.offset, error: '', storageError };
      if (saved.local) {
        const document: LyricsDocument = { text: saved.local.text, parsed: parseLrc(saved.local.text), source: '本地 LRC', origin: 'local' };
        setView({ ...base, document, localName: saved.local.name, phase: 'ready' });
        return;
      }
      if (saved.remote && !refresh) {
        const document: LyricsDocument = { text: saved.remote.text, parsed: parseLrc(saved.remote.text), source: saved.remote.source, origin: 'platform' };
        setView({ ...base, document, cached: true, phase: 'ready' });
        return;
      }
      setView({ ...base, phase: 'loading' });
      try {
        const document = await fetchLyrics(song, { signal: ticket.controller.signal, fetchImpl: sourceFetch });
        if (!live()) return;
        if (document.origin === 'platform') {
          try { await repository.saveRemote(song.id, document.text, document.source); } catch (error) { storageError = error instanceof Error ? error.message : '歌词尚未保存，当前可以继续阅读。'; }
        }
        if (live()) setView({ ...base, storageError, document, phase: 'ready' });
      } catch (error) {
        if (live()) setView({ ...base, phase: 'error', error: error instanceof Error ? error.message : '歌词获取失败，可重试或导入本地 LRC。' });
      }
    })().catch(error => { if (live()) setView({ key: song.id, phase: 'error', offset: 0, error: error instanceof Error ? error.message : '歌词暂时无法读取。', storageError: '' }); });
    return () => activeSession.cancel();
  }, [enabled, track.id, revision]);

  const changeOffset = useCallback((difference: number | 'reset') => {
    const before = latestView.current;
    if (!before || before.key !== track.id) return;
    const offset = normalizeLyricOffset(difference === 'reset' ? 0 : before.offset + difference);
    const next = { ...before, offset };
    latestView.current = next;
    setView(next);
    void repository.setOffset(track.id, offset).catch(error => { if (mounted.current) setNotice({ key: track.id, text: error instanceof Error ? error.message : '歌词偏移尚未保存。' }); });
  }, [track.id]);

  const importLocal = useCallback(async () => {
    const id = track.id;
    try {
      const picked = await pickLocalLyrics();
      if (!picked || !mounted.current) return false;
      if (latestTrack.current.id !== id) {
        setNotice({ key: latestTrack.current.id, text: '歌曲已切换，请为当前歌曲重新导入歌词。' });
        return false;
      }
      const document: LyricsDocument = { text: picked.text, parsed: parseLrc(picked.text), source: '本地 LRC', origin: 'local' };
      session.current.cancel();
      let storageError = '';
      try { await repository.saveLocal(id, picked.text, picked.name); } catch (error) { storageError = error instanceof Error ? error.message : '本地歌词未能保存，当前仍可查看。'; }
      if (!mounted.current || latestTrack.current.id !== id) return false;
      setView({ key: id, document, offset: latestView.current?.key === id ? latestView.current.offset : 0, localName: picked.name, phase: 'ready', storageError, error: '' });
      setNotice(null);
      return true;
    } catch (error) {
      if (mounted.current) setNotice({ key: id, text: error instanceof Error ? error.message : '歌词导入失败，原歌词保留。' });
      return false;
    }
  }, [track.id]);

  const reload = useCallback(async (clearLocal = false) => {
    const id = track.id;
    session.current.cancel();
    try { if (clearLocal) await repository.clearLocal(id); else await repository.clearRemote(id); }
    catch (error) {
      if (mounted.current) setNotice({ key: id, text: error instanceof Error ? error.message : '歌词缓存暂时无法清除。' });
      if (clearLocal) return false;
    }
    if (!mounted.current || latestTrack.current.id !== id) return false;
    force.current = true;
    setRevision(value => value + 1);
    return true;
  }, [track.id]);

  const current = view?.key === track.id ? view : null;
  const message = notice?.key === track.id ? notice.text : '';
  return useMemo(() => ({ current, message, setVisible, changeOffset, importLocal, reload }), [current, message, changeOffset, importLocal, reload]);
}

export const PlaybackLyricsContext = createContext<ReturnType<typeof usePlaybackLyrics> | null>(null);

export function useVisibleLyrics() {
  const lyrics = useContext(PlaybackLyricsContext);
  if (!lyrics) throw new Error('Missing PlaybackLyricsContext');
  const { setVisible } = lyrics;
  useEffect(() => {
    setVisible(true);
    return () => setVisible(false);
  }, [setVisible]);
  return lyrics;
}
