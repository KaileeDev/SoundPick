import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState, Image, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { artwork, demoTracks } from '../data/catalog';
import { queueForPlayback, Segment, shuffleTrack, validSegment } from '../lib/listening';
import { useSleepTimer, SleepSetting, SleepTimer } from './useSleepTimer';
import { nextIndex, Track } from '../lib/model';
import { PlaybackStorage } from '../lib/playback-storage';
import { newId, resolveAudio } from '../lib/files';
import { storedAudio } from '../lib/audio-files';
import { canSlowProgress, decodePlayerSnapshot, incompleteAudioError, IncompleteAudioError, PlaybackStallMonitor, PlayingClock, progressSaveInterval, PlayMode, previousPlayed, pushPlayHistory, RemotePlayback, waitForPlayback, waitingForAudio } from '../lib/playback';
import { automaticPlaybackPlatforms } from '../lib/preferred-playback';
import { platformNames } from '../lib/sources';
import { safeSourceMessage } from '../lib/source-diagnostics';
import { moveQueueTrack, queueTrack, upcomingTrack } from '../lib/queue';
import { playbackQueue, sameRecording, uniqueRecordings } from '../lib/recording-identity';
import { appleCoverURL, isMusicArtworkURL } from '../lib/music-artwork';
import { colorOsLyricInfo, islandTimeline } from '../lib/media-lyrics';
import { useTrackCover } from '../components/useTrackCover';
import { useLibrary } from './LibraryContext';
import { afterUnavailable, canStageNext } from '../lib/continuation';
import { useSources, type ResolvedTrack } from './SourcesContext';
import { PlaybackLyricsContext, usePlaybackLyrics } from './PlaybackLyrics';

const ISLAND_KEY = 'yinxinle.iphone.islandLyrics.v1';
type IslandPlayer = { setSoundPickLyrics?: (times: number[], lines: string[]) => void };
type IslandSetting = { enabled: boolean; setEnabled: (value: boolean) => void };

const SNAPSHOT_KEY = 'yinxinle.player.v1';
const POSITION_KEY = 'yinxinle.player.position.v1';
const publishColorOsLyrics = Platform.OS === 'android' && Platform.constants.Manufacturer.toLowerCase() === 'oppo';
type PlayerTab = 'cover' | 'lyrics' | 'queue';

const publishAppleCover = Platform.OS === 'ios' && !Platform.isMacCatalyst;
function mediaArtwork(cover: unknown): string | undefined {
  if (publishAppleCover) return appleCoverURL(cover);
  if (Platform.OS === 'android' && typeof cover === 'string' && isMusicArtworkURL(cover)) return cover;
}

function trackArtwork(track: Track, cover = track.cover) {
  if (publishAppleCover && track.source === 'demo' && typeof artwork[cover] === 'number') {
    return Image.resolveAssetSource(artwork[cover])?.uri;
  }
  return mediaArtwork(cover) ?? mediaArtwork(track.musicInfo?.img);
}

function lockScreenMetadata(track: Track, artworkUrl = trackArtwork(track), lyricInfo?: string) {
  return { title: track.title, artist: track.artist, albumTitle: track.album, artworkUrl, ...(lyricInfo ? { lyricInfo } : {}) };
}

// The legacy Apple adapter takes only the first two arguments.
function activateSession(player: {
  setActiveForLockScreen(active: boolean, metadata: ReturnType<typeof lockScreenMetadata>,
    options?: { showNextTrack: boolean; showPreviousTrack: boolean; showSeekForward: boolean; showSeekBackward: boolean }): void;
}, track: Track) {
  player.setActiveForLockScreen(true, lockScreenMetadata(track), Platform.OS === 'android'
    ? { showNextTrack: true, showPreviousTrack: true, showSeekForward: false, showSeekBackward: false }
    : undefined);
}

export type PlayTrackOptions = { mode?: PlayMode; playOnce?: boolean };
type Player = {
  islandLyrics: IslandSetting | null;
  current: Track; queue: Track[]; nextTrackId: string | null; playing: boolean; loading: boolean; buffering: boolean; phase: string; error: string; ready: boolean;
  mode: PlayMode; volume: number; sleep: SleepTimer; playOnce: boolean;
  segment: Segment | null; repeatSegment: (segment: Segment) => void; stopSegment: () => void;
  playTrack: (track: Track, tracks?: Track[], options?: PlayTrackOptions) => Promise<void>; toggle: () => void; next: () => void; previous: () => void;
  seekWarning: string; readPosition: () => number; seek: (n: number) => void; setMode: (mode: PlayMode) => void; setVolume: (n: number) => void; removeFromQueue: (id: string) => void; setSleep: (minutes: SleepSetting) => void;
  retry: () => void; cancel: () => void; resumeRemote: (snapshot: RemotePlayback) => void;
  releaseAudio: (ids: string[]) => void;
  overlay: 'player' | 'queue' | 'albums' | null; openPlayer: () => void; openAlbums: () => void; openQueue: () => void; closeOverlay: () => void;
  playerTab: PlayerTab; setPlayerTab: (tab: PlayerTab) => void; openLyrics: () => void; hasLoadedSong: boolean;
  addToQueue: (track: Track, placement?: 'next' | 'end') => void; moveInQueue: (id: string, index: number) => void; clearQueue: () => void;
  streamInfo: { trackId: string; quality: string; sourceName: string; sourceId?: string; platform?: string; offline?: boolean } | null;
};
const PlayerContext = createContext<Player | null>(null);
const ClockContext = createContext({ time: 0, duration: 0 });

export function PlayerProvider({ children }: React.PropsWithChildren) {
  const library = useLibrary(), sources = useSources();
  const { sharePlayback, publishPlayback } = library;
  const player = useAudioPlayer(null, {
    updateInterval: 500,
    // Keep decoding and queue control on iOS. AirPlay carries audio via the session.
    ...(Platform.OS === 'ios' && !Platform.isMacCatalyst ? { allowsExternalPlayback: false } : {}),
  });
  const status = useAudioPlayerStatus(player);
  const [hiddenClock, setHiddenClock] = useState<{ id: string; time: number } | null>(null);
  const lockScreenPlayer = useRef<typeof player | null>(null);
  const enginePlaying = status.playing || (Platform.OS === 'web' && player.playing);
  const waiting = Platform.OS !== 'web' && waitingForAudio(status);
  const [current, setCurrent] = useState(demoTracks[0]), [queue, setQueue] = useState(demoTracks);
  const [mode, setMode] = useState<PlayMode>('order'), [volume, setVolumeState] = useState(.75);
  const [loading, setLoading] = useState(false), [phase, setPhase] = useState(''), [error, setError] = useState(''), [ready, setReady] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const clock = useRef(new PlayingClock());
  const stallMonitor = useRef(new PlaybackStallMonitor());
  const [loadedTrackId, setLoadedTrackId] = useState('');
  const [overlay, setOverlay] = useState<Player['overlay']>(null), [streamInfo, setStreamInfo] = useState<Player['streamInfo']>(null);
  const [playerTab, setPlayerTab] = useState<PlayerTab>('cover');
  const openLyrics = useCallback(() => { setPlayerTab('lyrics'); setOverlay('player'); }, []);
  const openPlayer = useCallback(() => setOverlay('player'), []), openAlbums = useCallback(() => setOverlay('albums'), []), openQueue = useCallback(() => setOverlay('queue'), []), closeOverlay = useCallback(() => setOverlay(null), []);
  const [resumePosition, setResumePosition] = useState(0), [historyIds, setHistoryIds] = useState<string[]>([]);
  const [playOnce, setPlayOnce] = useState(false);
  const [segment, setSegment] = useState<Segment | null>(null);
  const activeSegment = useRef<Segment | null>(null);
  const stopSegment = useCallback(() => { activeSegment.current = null; setSegment(null); }, []);
  const seekRevision = useRef(0), mounted = useRef(true), snapshotReadable = useRef(false);
  const [seekWarning, setSeekWarning] = useState('');
  useEffect(() => {
    if (!seekWarning) return;
    const timeout = setTimeout(() => setSeekWarning(''), 5000);
    return () => clearTimeout(timeout);
  }, [seekWarning]);
  const seekEngine = useCallback(async (seconds: number) => {
    clock.current.reset();
    const revision = seekRevision.current;
    await player.seekTo(seconds, 0, 0);
    if (revision !== seekRevision.current || !mounted.current) return;
    // HTMLMediaElement can silently clamp a seek to zero on a server
    // without byte ranges. Do not run an unbounded rewind loop there.
    if (Platform.OS === 'web' && Math.abs(player.currentTime - seconds) > .75) {
      stopSegment();
      setSeekWarning('当前音频无法跳到这里，已按实际进度播放。');
    } else setSeekWarning('');
  }, [player, stopSegment]);
  const [nextTrackId, setNextTrackIdState] = useState<string | null>(null), priorityNextId = useRef<string | null>(null);
  const setNextTrackId = useCallback((id: string | null) => { priorityNextId.current = id; setNextTrackIdState(id); }, []);
  const staged = useRef<{ token: string; from: string; song: Track; played: Track; media: ResolvedTrack } | null>(null);
  const handoffSerial = useRef(0);
  const dropNext = useCallback(() => {
    const old = staged.current;
    staged.current = null;
    if (old) (player as typeof player & { setSoundPickNext?: (url: string | null, token: string) => boolean })
      .setSoundPickNext?.(null, old.token);
  }, [player]);
  const lastPosition = useRef(0);
  const attempt = useRef<AbortController | null>(null), loadedId = useRef(''), objectURL = useRef(''), autoRetries = useRef(0), handledError = useRef('');
  const eventError = useRef<string | null>(null), wantsPlayback = useRef(false);
  const lastPlayedId = useRef<string | null>(null);
  const proof = useRef<{ sourceId: string; track: Track; last: number; advanced: number; verified: boolean } | null>(null);
  const latest = useRef({ current, queue, mode, playOnce, volume, status, resumePosition, historyIds, ready, loading, error });
  const dependencies = useRef({ library, sources });
  useLayoutEffect(() => { latest.current = { current, queue, mode, playOnce, volume, status, resumePosition, historyIds, ready, loading, error }; dependencies.current = { library, sources }; });
  const hasLoadedSong = loadedTrackId === current.id;
  const cover = useTrackCover(current, (publishAppleCover || Platform.OS === 'android') && hasLoadedSong);
  const islandPlayer = player as typeof player & IslandPlayer;
  const supportsIsland = Platform.OS === 'ios' && !Platform.isPad && !Platform.isMacCatalyst &&
    typeof islandPlayer.setSoundPickLyrics === 'function';
  const [islandEnabled, setIslandEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    if (!supportsIsland) return;
    let active = true;
    void AsyncStorage.getItem(ISLAND_KEY).then(value => {
      if (active) setIslandEnabled(value === '1');
    }, () => {
      if (!active) return;
      setIslandEnabled(false);
      dependencies.current.library.setNotice('未能读取灵动岛歌词设置，已暂时关闭。');
    });
    return () => { active = false; };
  }, [supportsIsland]);
  const islandLyrics = useMemo<IslandSetting | null>(() => !supportsIsland || islandEnabled === null ? null : {
    enabled: islandEnabled,
    setEnabled(value) {
      setIslandEnabled(value);
      void AsyncStorage.setItem(ISLAND_KEY, value ? '1' : '0').catch(() => {
        dependencies.current.library.setNotice('灵动岛歌词设置未能保存，本次播放仍然有效。');
      });
    },
  }, [supportsIsland, islandEnabled]);
  const publishIsland = islandLyrics?.enabled === true;
  const lyrics = usePlaybackLyrics(current, (publishColorOsLyrics || publishIsland) && (loading || hasLoadedSong));
  const parsedLyrics = lyrics.current?.document?.parsed;
  const lyricOffset = lyrics.current?.offset ?? 0;
  const sentIslandLyrics = useRef(false);
  useEffect(() => {
    if (!supportsIsland) return;
    const active = publishIsland && hasLoadedSong && !loading && !error && loadedId.current === current.id;
    if (!active && !sentIslandLyrics.current) return;
    const { times, lines } = islandTimeline(active ? parsedLyrics : undefined, lyricOffset);
    if (!times.length && !sentIslandLyrics.current) return;
    islandPlayer.setSoundPickLyrics?.(times, lines);
    sentIslandLyrics.current = times.length > 0;
  }, [supportsIsland, publishIsland, hasLoadedSong, loading, error, current.id, parsedLyrics, lyricOffset, islandPlayer]);
  const lyricInfo = useMemo(() => publishColorOsLyrics && parsedLyrics ? colorOsLyricInfo(current, parsedLyrics, lyricOffset) : undefined, [current, lyricOffset, parsedLyrics]);
  useEffect(() => {
    if (!hasLoadedSong || loadedId.current !== current.id) return;
    if (Platform.OS === 'android') {
      player.updateLockScreenMetadata(lockScreenMetadata(current, mediaArtwork(cover), lyricInfo));
    } else if (publishAppleCover && cover !== current.cover) {
      // NetEase album details may arrive after the player became active.
      const url = trackArtwork(current, cover);
      if (url && url !== trackArtwork(current)) player.updateLockScreenMetadata(lockScreenMetadata(current, url));
    }
  }, [cover, current, hasLoadedSong, lyricInfo, player]);
  // Give slow sources a head start without fetching the audio itself.
  const nearEnd = status.duration > 0 && status.duration - status.currentTime <= 15;
  useEffect(() => {
    if (loading || error || !hasLoadedSong || !enginePlaying || waiting) return;
    if (Platform.OS === 'android' && nearEnd) return;
    const prepare = () => {
      if (!mounted.current || !wantsPlayback.current || !player.playing) return;
      const s = latest.current;
      if (s.loading || s.error || loadedId.current !== s.current.id || s.current.id !== current.id) return;
      const upcoming = upcomingTrack(s.queue, s.current.id, priorityNextId.current, s.mode === 'order', s.playOnce);
      if (upcoming?.source === 'custom' && upcoming.id !== s.current.id) dependencies.current.sources.prefetchTrack(upcoming, nearEnd ? 17_000 : 0);
    };
    // Background JS timers can sleep through the entire end of the track.
    if (nearEnd || AppState.currentState === 'background') { prepare(); return; }
    const timer = setTimeout(prepare, 750);
    return () => clearTimeout(timer);
  }, [current.id, enginePlaying, error, hasLoadedSong, loading, mode, nearEnd, nextTrackId, playOnce, player, queue, waiting]);
  const lastSaved = useRef(0), restored = useRef(false);
  const [storage] = useState(() => new PlaybackStorage(
    text => AsyncStorage.setItem(SNAPSHOT_KEY, text),
    library.setNotice, undefined,
    Platform.OS === 'web' ? undefined : { id: newId, write: text => AsyncStorage.setItem(POSITION_KEY, text) },
  ));
  const save = useCallback((periodic = false) => {
    const s = latest.current; if (!s.ready || !snapshotReadable.current) return;
    let position = s.resumePosition;
    if (!s.error && loadedId.current === s.current.id) {
      try { position = player.currentTime || 0; } catch { position = s.status.currentTime || 0; }
      // The decoder may reset its clock before the interruption effect runs.
      // A genuine seek to zero is still saved when there is no media error.
      if (!position && (eventError.current || s.status.error)) position = lastPosition.current;
    }
    lastSaved.current = Date.now();
    storage.save(dependencies.current.library.tracks, s.queue, {
      version: 1, currentId: s.current.id, position, mode: s.mode, volume: s.volume, historyIds: s.historyIds,
      ...(s.playOnce && s.mode === 'order' ? { playOnce: true } : {}),
      lastPlayedId: lastPlayedId.current, nextTrackId: priorityNextId.current,
    }, periodic);
  }, [player, storage]);
  useEffect(() => {
    if (!library.ready || restored.current) return;
    restored.current = true;
    void Promise.all([
      AsyncStorage.getItem(SNAPSHOT_KEY),
      Platform.OS === 'web' ? null : AsyncStorage.getItem(POSITION_KEY).catch(() => null),
    ]).then(([raw, tick]) => {
      if (!mounted.current) return;
      const library = dependencies.current.library;
      const deleted = new Set(library.library.records.filter(record => record.kind === 'track' && record.deleted).map(record => record.id.slice(6)));
      const tracks = library.tracks, snapshot = decodePlayerSnapshot(raw, tracks, deleted, tick);
      snapshotReadable.current = raw === null || !!snapshot;
      if (raw !== null && !snapshot) library.setNotice('上次队列无法恢复，选择歌曲后将保存新的播放记录。');
      if (snapshot) {
        const known = new Map<string, Track>();
        for (const track of snapshot.queueTracks ?? []) known.set(track.id, track);
        for (const track of tracks) known.set(track.id, track);
        const current = known.get(snapshot.currentId)!;
        const savedQueue = snapshot.queueIds.flatMap(id => known.get(id) || []);
        const restoredQueue = savedQueue.some(track => sameRecording(track, current)) ? playbackQueue(savedQueue, current) : uniqueRecordings(savedQueue);
        setCurrent(current); setQueue(restoredQueue); setPlayOnce(snapshot.playOnce === true);
        setMode(snapshot.mode); setVolumeState(snapshot.volume); setResumePosition(snapshot.position); setHistoryIds(snapshot.historyIds);
        lastPlayedId.current = snapshot.lastPlayedId ?? null;
        setNextTrackId(restoredQueue.some(track => track.id === snapshot.nextTrackId) ? snapshot.nextTrackId ?? null : null);
      }
      setReady(true);
    }, () => { if (mounted.current) { setReady(true); dependencies.current.library.setNotice('上次播放状态无法读取，音乐库未受影响。'); } });
  }, [library.ready, setNextTrackId]);
  const cancel = useCallback(() => {
    dropNext();
    wantsPlayback.current = false;
    clock.current.reset(); stallMonitor.current.reset(); setBuffering(false);
    attempt.current?.abort(); dependencies.current.sources.cancelResolve(); player.pause();
    const s = latest.current;
    const position = loadedId.current === s.current.id ? player.currentTime : s.resumePosition;
    latest.current = { ...s, loading: false, resumePosition: position };
    setResumePosition(position);
    setLoading(false); setPhase(''); save();
  }, [player, save, dropNext]);
  useEffect(() => {
    mounted.current = true;
    void setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' }).catch(() => dependencies.current.library.setNotice('后台播放初始化失败，前台播放仍可尝试。'));
    const subscription = AppState.addEventListener('change', state => {
      const s = latest.current;
      if (state !== 'active') save();
      setHiddenClock(state === 'background'
        ? { id: s.current.id, time: loadedId.current === s.current.id ? s.status.currentTime : s.resumePosition }
        : null);
    });
    const audioEvents = player.addListener('playbackStatusUpdate', next => {
      // Route loss also applies while the next URL or native item is still
      // loading, before loadedId is set. Never let that work start on speaker.
      if ('soundPickRouteLost' in next && next.soundPickRouteLost === true) {
        // A pending seek, segment replay or end event must also lose its
        // right to start. The decoder can already be reporting an error.
        if (latest.current.loading || wantsPlayback.current) cancel();
        return;
      }
      if ('soundPickTrackCommand' in next) return;
      // External pause can arrive while the old item is stopped and the new
      // URL is still resolving. No decoder state change is guaranteed then.
      if ('soundPickInterrupted' in next && next.soundPickInterrupted === true && latest.current.loading && !loadedId.current) {
        cancel();
        return;
      }
      eventError.current = next.error;
      // Playback can be resumed from a headset or the system media session.
      const s = latest.current;
      if (loadedId.current !== s.current.id || next.error || next.didJustFinish || s.error) return;
      if ('soundPickInterrupted' in next && next.soundPickInterrupted === true) {
        // Native focus owns any permitted resume. A startup timeout must never
        // request focus a second time, change provider or play over a call.
        wantsPlayback.current = false;
        clock.current.reset(); stallMonitor.current.reset(); setBuffering(false);
        if (s.loading) {
          attempt.current?.abort();
          latest.current.loading = false;
          setLoading(false); setPhase('');
        }
        save();
        return;
      }
      if (next.playing) {
        wantsPlayback.current = true;
        if (Number.isFinite(next.currentTime)) lastPosition.current = next.currentTime;
      } else if (!s.loading && (next.isLoaded || next.isBuffering) && next.timeControlStatus === 'paused' && !player.playing
        && (next.duration <= 0 || next.currentTime < next.duration - .5)) {
        // A pause outside the app must not be undone by a late transport error.
        wantsPlayback.current = false;
      }
    });
    const pageHide = () => save(); if (Platform.OS === 'web') window.addEventListener('pagehide', pageHide);
    return () => {
      save(); mounted.current = false;
      subscription.remove(); audioEvents.remove();
      if (Platform.OS === 'web') window.removeEventListener('pagehide', pageHide);
      // Keep the current play request when React immediately reattaches these listeners.
      void Promise.resolve().then(() => {
        if (mounted.current) return;
        attempt.current?.abort(); dependencies.current.sources.cancelResolve();
        if (objectURL.current && Platform.OS === 'web') URL.revokeObjectURL(objectURL.current);
      });
    };
  }, [save, player, cancel]);
  useEffect(() => { save(); }, [current.id, queue, mode, playOnce, volume, ready, historyIds, nextTrackId, status.playing, resumePosition, error, save]);
  useEffect(() => {
    const background = Platform.OS !== 'web' && AppState.currentState === 'background';
    if (Date.now() - lastSaved.current >= progressSaveInterval(background, status.playing)) save(status.playing);
  }, [status.currentTime, status.playing, save]);

  const { sleep, setSleep: scheduleSleep, expire } = useSleepTimer(cancel, library.setNotice);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const native = player as typeof player & { setSoundPickEconomy?: (enabled: boolean) => void };
    const deadline = sleep?.kind === 'time' ? sleep.deadline : null;
    let slow: boolean | undefined;
    const adjust = (state: string) => {
      const enabled = canSlowProgress(state, loading || !!segment, deadline, Date.now());
      if (enabled === slow) return;
      slow = enabled;
      native.setSoundPickEconomy?.(enabled);
    };
    adjust(AppState.currentState ?? 'active');
    const change = AppState.addEventListener('change', adjust);
    // A JS timeout alone may be suspended on the lock screen. Reuse the
    // real progress notifications to restore precision before the deadline.
    const progress = deadline === null ? null : player.addListener('playbackStatusUpdate', () => {
      if (slow) adjust(AppState.currentState ?? 'active');
    });
    return () => { change.remove(); progress?.remove(); };
  }, [player, loading, segment, sleep]);

  // The React view can be suspended at the end of a long track. Use the
  // player's clock directly and attach only one fresh URL to Media3.
  useEffect(() => {
    const native = player as typeof player & { setSoundPickNext?: (url: string | null, token: string) => boolean };
    if (Platform.OS !== 'android' || !native.setSoundPickNext || !hasLoadedSong || segment || sleep?.kind === 'end') return;
    const song = upcomingTrack(queue, current.id, nextTrackId, mode === 'order', playOnce);
    if (!song || song.id === current.id || song.source !== 'custom') return;
    const deadline = sleep?.kind === 'time' ? sleep.deadline : null;
    let active = true, retryAt = 0;
    const eligible = () => active && wantsPlayback.current && !latest.current.loading && !activeSegment.current &&
      loadedId.current === current.id && latest.current.current.id === current.id && player.playing &&
      canStageNext(player.duration, player.currentTime, false, deadline, Date.now());
    const prepare = () => {
      if (!eligible()) {
        if (staged.current?.from === current.id && player.duration - player.currentTime > 22) dropNext();
        return;
      }
      if (staged.current || Date.now() < retryAt) return;
      retryAt = Date.now() + 6000;
      const source = dependencies.current.sources;
      source.prefetchTrack(song, 25000, (played, media) => {
        void (async () => {
          if (!eligible() || staged.current || await storedAudio(song.id) ||
            (song.id !== played.id && await storedAudio(played.id))) return;
          if (!eligible() || staged.current) return;
          const token = String(++handoffSerial.current);
          if (native.setSoundPickNext?.(media.url, token)) staged.current = { token, from: current.id, song, played, media };
        })().catch(() => { /* The regular start path still handles a failed preparation. */ });
      });
    };
    const clockListener = player.addListener('playbackStatusUpdate', event => {
      if (event.playing && event.duration > 0 && !('soundPickTransition' in event)) prepare();
    });
    prepare();
    return () => { active = false; clockListener.remove(); dropNext(); };
  }, [player, current.id, queue, nextTrackId, mode, playOnce, hasLoadedSong, segment, sleep,
    sources.active?.id, sources.quality, sources.status, dropNext]);

  const start = useCallback(async function startTrack(track: Track, tracks?: Track[], position = 0, history?: string[], retryCount = 0, visited?: string[]): Promise<void> {
    if (!latest.current.ready) return;
    const before = latest.current;
    const targetQueue = queueForPlayback(before.queue, track, tracks);
    if (targetQueue.length > 10000) {
      dependencies.current.library.setNotice('队列超过 10,000 首，请选择较短的列表。');
      return;
    }
    dropNext();
    snapshotReadable.current = true;
    setSeekWarning(''); setPhase('正在加载音频…');
    attempt.current?.abort(); dependencies.current.sources.cancelResolve(track); player.pause();
    const controller = new AbortController(); attempt.current = controller;
    lastPosition.current = position;
    const startedAt = Date.now();
    const trace = (stage: string, platform?: string) => { if (__DEV__) console.info('[SoundPick播放]', JSON.stringify({ track: track.title, stage, platform, elapsedMs: Date.now() - startedAt })); };
    trace('切歌');
    wantsPlayback.current = true;
    const live = () => mounted.current && attempt.current === controller && !controller.signal.aborted;
    loadedId.current = ''; setLoadedTrackId(''); setStreamInfo(null); proof.current = null; handledError.current = ''; autoRetries.current = retryCount;
    clock.current.reset(); stallMonitor.current.reset(); setBuffering(false);
    seekRevision.current++;
    if (track.id !== before.current.id) stopSegment();
    if (priorityNextId.current === track.id || !targetQueue.some(t => t.id === priorityNextId.current)) setNextTrackId(null);
    const historyNext = history ?? (lastPlayedId.current ? pushPlayHistory(before.historyIds, lastPlayedId.current, track.id) : before.historyIds);
    latest.current = { ...before, current: track, queue: targetQueue, historyIds: historyNext, resumePosition: position, loading: true, error: '' };
    setCurrent(track); setQueue(targetQueue); setHistoryIds(historyNext); setResumePosition(position); setError(''); setLoading(true);
    let failure: unknown;
    const sourceAtStart = dependencies.current.sources;
    const automatic = automaticPlaybackPlatforms(track, Object.keys(sourceAtStart.definitions));
    const readCopy = async (item: Track) => {
      if (item.source === 'demo') return null;
      try { return await storedAudio(item.id); }
      catch (error) {
        if (item.source === 'local') throw error;
        if (live()) dependencies.current.library.setNotice('本机副本暂时无法读取，正在尝试在线播放。');
        return null;
      }
    };
    const sameSource = () => dependencies.current.sources.active?.id === sourceAtStart.active?.id
      && dependencies.current.sources.status === sourceAtStart.status
      && dependencies.current.sources.quality === sourceAtStart.quality;
    try {
      const originalCopy = await readCopy(track);
      if (!live()) { if (originalCopy?.uri.startsWith('blob:')) URL.revokeObjectURL(originalCopy.uri); return; }
      const platforms = originalCopy || !automatic.length ? [undefined] : automatic;
      for (const platform of platforms) {
        if (!live()) return;
        if (!originalCopy && track.source === 'custom' && !sameSource()) throw new Error('播放请求已取消或音源已切换。');
        let playbackTrack = track;
        if (platform && platform !== track.platform) {
          setPhase(`正在匹配${platformNames[platform]}…`);
          try {
            playbackTrack = await sourceAtStart.matchPlaybackTrack(track, platform, controller.signal);
          } catch (error) {
            failure = error;
            continue;
          }
        }
        if (!live()) return;
        if (!originalCopy && track.source === 'custom' && !sameSource()) throw new Error('播放请求已取消或音源已切换。');
        // A single provider retains its fresh-URL retry. With alternatives, try the next provider first.
        const lastRound = platforms.length === 1 ? 1 : retryCount;
        for (let round = retryCount; round <= lastRound; round++) {
          let usedLocalCopy = false;
          try {
            autoRetries.current = round;
            const cached = round === retryCount && playbackTrack.id === track.id ? originalCopy : await readCopy(playbackTrack);
            usedLocalCopy = !!cached;
            if (!live()) { if (cached?.uri.startsWith('blob:')) URL.revokeObjectURL(cached.uri); return; }
            setPhase(round ? '正在重试…' : track.source === 'custom' && !cached ? '正在解析音源…' : '正在加载音频…');
            trace(cached ? '本机副本就绪' : '本机副本检查完成');
            const resolved = track.source === 'custom' && !cached ? await sourceAtStart.resolveTrackDetails(playbackTrack) : null;
            const source = cached?.uri || (resolved ? resolved.url : track.source === 'url' ? track.url : track.source === 'demo' ? await resolveAudio(track) : null);
            trace('播放地址就绪', resolved?.platform);
            if (!live()) { if (typeof source === 'string' && source.startsWith('blob:')) URL.revokeObjectURL(source); return; }
            if (!source) throw new Error('这首本地音乐尚未导入此设备。请在音乐库中导入音频。');
            setStreamInfo(cached ? { trackId: track.id, offline: true, quality: cached.entry?.quality || cached.entry?.format || '原文件', sourceName: cached.entry?.kind === 'download' ? `离线副本${cached.entry.sourceName ? ` · ${cached.entry.sourceName}` : ''}` : '本地音乐' } : resolved ? { trackId: track.id, quality: resolved.quality, sourceName: resolved.sourceName, sourceId: resolved.sourceId, platform: resolved.platform } : { trackId: track.id, quality: track.source === 'demo' ? 'WAV' : '未知', sourceName: track.source === 'demo' ? '原创试听' : '音频直链' });
            if (track.source === 'custom') dependencies.current.library.ensureTrack(track);
            player.pause();
            if (objectURL.current && Platform.OS === 'web') URL.revokeObjectURL(objectURL.current);
            objectURL.current = typeof source === 'string' && source.startsWith('blob:') ? source : '';
            eventError.current = null; player.replace(source); player.volume = latest.current.volume;
            setPhase('正在缓冲…');
            const readStatus = () => {
              const liveStatus = player.currentStatus;
              const sample = { ...liveStatus, isLoaded: player.isLoaded, error: eventError.current || liveStatus.error };
              // Web derives both status flags from readyState. The transport
              // can still be running while that flag lags. Require advancing
              // time in that case, but never count a seek on a paused player.
              if (Platform.OS === 'web' && player.playing && !sample.playing) {
                return { ...sample, playing: true, isBuffering: true, timeControlStatus: 'waitingToPlayAtSpecifiedRate' };
              }
              return sample;
            };
            const observe = (check: () => void) => player.addListener('playbackStatusUpdate', check);
            const expected = playbackTrack.source === 'custom' ? playbackTrack.duration : 0;
            await waitForPlayback(readStatus, controller.signal, 'loaded', 12000, expected, observe);
            trace('音频载入');
            if (!live()) return;
            // A seek while a URL is resolving supersedes the original resume position.
            let target = latest.current.resumePosition;
            while (target > 0 || target !== position) {
              await seekEngine(player.duration > 0 ? Math.min(target, Math.max(0, player.duration - .2)) : target);
              if (!live()) return;
              if (target === latest.current.resumePosition) break;
              position = target;
              target = latest.current.resumePosition;
            }
            // Suspended timers may be overdue by the time a slow source becomes ready.
            if (!live() || expire(false)) return;
            loadedId.current = track.id; setLoadedTrackId(track.id);
            // On Android, activating the same Expo Audio player again tears down
            // its Media3 session. A late stop from the old controller can then
            // silence the next track. Only the metadata changes between songs.
            if (Platform.OS === 'android' && lockScreenPlayer.current === player) {
              player.updateLockScreenMetadata(lockScreenMetadata(track));
            } else {
              activateSession(player, track);
              lockScreenPlayer.current = player;
            }
            proof.current = resolved ? { sourceId: resolved.sourceId, track: playbackTrack, last: player.currentTime, advanced: 0, verified: false } : null;
            player.play();
            await waitForPlayback(readStatus, controller.signal, 'playing', 8000, expected, observe);
            trace('播放开始', resolved?.platform);
            if (!live()) return;
            latest.current.loading = false;
            lastPlayedId.current = track.id;
            setLoading(false); setPhase(''); dependencies.current.library.recordPlay(track.id); save();
            return;
          } catch (error) {
            if (!live()) return;
            if (track.source === 'custom') dependencies.current.sources.invalidateResolvedTrack(playbackTrack);
            failure = error;
            loadedId.current = ''; setLoadedTrackId(''); setStreamInfo(null); player.pause(); proof.current = null;
            const sourceId = sourceAtStart.active?.id;
            if (!usedLocalCopy && track.source === 'custom' && sourceId && sameSource()) {
              dependencies.current.sources.reportCheck(sourceId, 'playback', false, safeSourceMessage(error), playbackTrack.platform);
            }
            if (error instanceof IncompleteAudioError || track.source === 'local' || track.source === 'demo' || (track.source === 'custom' && !sameSource())) break;
          }
        }
      }
    } catch (error) {
      failure = error;
    }
    if (!live()) return;
    if (visited && track.source === 'custom' && sameSource() && wantsPlayback.current &&
      latest.current.mode === 'order' && latest.current.queue === targetQueue && !priorityNextId.current &&
      !(failure instanceof IncompleteAudioError) && !expire(false)) {
      const alternative = afterUnavailable(targetQueue, track.id, visited, latest.current.playOnce);
      if (alternative) {
        dependencies.current.library.setNotice('上一首暂时无法播放，已尝试下一首。');
        return startTrack(alternative, undefined, 0, undefined, 0, [...visited, track.id]);
      }
    }
    const message = safeSourceMessage(failure || '播放失败');
    setLoading(false); setPhase(''); setError(message); handledError.current = track.id;
  }, [player, save, setNextTrackId, expire, stopSegment, seekEngine, dropNext]);
  const playTrack = useCallback((track: Track, tracks?: Track[], options?: PlayTrackOptions) => {
    if (tracks?.length) { setNextTrackId(null); setPlayOnce(options?.playOnce === true); }
    stopSegment();
    if (options?.mode) { latest.current = { ...latest.current, mode: options.mode }; setMode(options.mode); }
    const changedList = tracks?.length && (tracks.length !== latest.current.queue.length || tracks.some((item, index) => item.id !== latest.current.queue[index]?.id));
    return start(track, tracks, 0, changedList ? [] : undefined);
  }, [start, setNextTrackId, stopSegment]);
  const setSleep = useCallback((setting: SleepSetting) => {
    if (setting === 'end') stopSegment();
    scheduleSleep(setting);
  }, [scheduleSleep, stopSegment]);
  const changeMode = useCallback((value: PlayMode) => {
    setPlayOnce(false);
    latest.current.mode = value;
    setMode(value);
  }, []);
  const retry = useCallback(() => {
    const s = latest.current;
    if (dependencies.current.library.library.records.some(r => r.id === `track:${s.current.id}` && r.deleted)) { dependencies.current.library.setNotice('这首歌已从音乐库删除，请选择其他音乐。'); return; }
    void start(s.current, s.queue, loadedId.current === s.current.id && !s.error ? player.currentTime : s.resumePosition, s.historyIds);
  }, [start, player]);
  const releaseAudio = useCallback((ids: string[]) => {
    if (!ids.includes(latest.current.current.id)) return;
    stopSegment(); cancel(); loadedId.current = ''; setLoadedTrackId(''); proof.current = null; setStreamInfo(null);
    if (objectURL.current && Platform.OS === 'web') URL.revokeObjectURL(objectURL.current); objectURL.current = '';
  }, [cancel, stopSegment]);
  useEffect(() => {
    const deleted = new Set(library.library.records.filter(r => r.kind === 'track' && r.deleted).map(r => r.id.slice(6)));
    const s = latest.current, remaining = s.queue.filter(t => !deleted.has(t.id));
    if (priorityNextId.current && deleted.has(priorityNextId.current)) setNextTrackId(null);
    if (remaining.length !== s.queue.length) setQueue(remaining);
    if (!remaining.length && s.playOnce) setPlayOnce(false);
    if (!deleted.has(s.current.id)) return;
    stopSegment(); cancel(); loadedId.current = ''; setLoadedTrackId(''); setResumePosition(0);
    const next = remaining[0] || library.tracks[0];
    if (next?.id === priorityNextId.current) setNextTrackId(null);
    if (next) { setCurrent(next); setError(''); } else setError('这首歌已从音乐库删除，请选择其他音乐。');
  }, [library.library.records, library.tracks, cancel, setNextTrackId, stopSegment]);
  const toggle = useCallback(() => {
    const s = latest.current;
    if (s.loading) { cancel(); return; }
    if (loadedId.current !== s.current.id || s.error) { retry(); return; }
    if (player.playing || (wantsPlayback.current && waitingForAudio(player.currentStatus))) {
      wantsPlayback.current = false;
      clock.current.reset(); stallMonitor.current.reset(); setBuffering(false);
      player.pause(); save();
    }
    else {
      wantsPlayback.current = true;
      if (s.status.didJustFinish) {
        const controller = new AbortController(); attempt.current?.abort(); attempt.current = controller;
        void player.seekTo(0).then(() => { if (mounted.current && attempt.current === controller && !controller.signal.aborted && wantsPlayback.current && loadedId.current === s.current.id && latest.current.current.id === s.current.id) player.play(); }).catch(() => { if (!controller.signal.aborted) dependencies.current.library.setNotice('暂时无法重新播放，请重试。'); });
      } else player.play();
    }
  }, [player, retry, cancel, save]);
  const next = useCallback(() => {
    const s = latest.current, i = s.queue.findIndex(t => t.id === s.current.id);
    const priority = s.queue.find(t => t.id === priorityNextId.current);
    if (priority) { void start(priority); return; }
    const track = s.mode === 'shuffle' ? shuffleTrack(s.queue, s.current, s.historyIds) : s.queue[nextIndex(i, s.queue.length, 'order')];
    if (track) { stopSegment(); void start(track); }
  }, [start, stopSegment]);
  const previous = useCallback(() => {
    const s = latest.current, position = loadedId.current === s.current.id ? player.currentTime : s.resumePosition;
    stopSegment();
    if (position > 3) { if (loadedId.current) void player.seekTo(0).catch(() => dependencies.current.library.setNotice('暂时无法跳转。')); else setResumePosition(0); return; }
    if (s.mode === 'shuffle') {
      const previous = previousPlayed(s.historyIds, s.current.id, s.queue);
      if (previous) void start(previous.track, undefined, 0, previous.history);
      return;
    }
    const i = s.queue.findIndex(t => t.id === s.current.id);
    if (s.queue.length) void start(s.queue[(i - 1 + s.queue.length) % s.queue.length], undefined, 0, s.historyIds);
  }, [player, start, stopSegment]);
  const ended = useRef(false);
  // Only an active loop needs finer resolution than the shared status clock.
  // At EOF some engines pause automatically. Resume only the same play request.
  const rewinding = useRef<Segment | null>(null);
  const rewind = useCallback((part: Segment, atEnd: boolean) => {
    if (rewinding.current === part || activeSegment.current !== part) return;
    const revision = ++seekRevision.current;
    rewinding.current = part;
    const live = () => mounted.current && activeSegment.current === part && revision === seekRevision.current;
    void seekEngine(part.start).then(() => {
      if (live() && wantsPlayback.current && (atEnd || player.currentStatus.didJustFinish) && !expire(false)) player.play();
    }).catch(() => {
      if (live()) { stopSegment(); dependencies.current.library.setNotice('片段跳转失败，已退出复听。'); }
    }).finally(() => { if (rewinding.current === part) rewinding.current = null; });
  }, [player, stopSegment, seekEngine, expire]);
  useEffect(() => {
    if (!segment || !hasLoadedSong || !enginePlaying || loading || error) return;
    const timer = setInterval(() => {
      if (wantsPlayback.current && player.playing && player.currentTime >= segment.end) rewind(segment, false);
    }, 70);
    return () => clearInterval(timer);
  }, [segment, hasLoadedSong, enginePlaying, loading, error, player, rewind]);
  // Some decoders expose duration only after play begins. Reject a late preview
  // too, before completion handling can advance the queue or record success.
  useEffect(() => {
    const s = latest.current;
    if (s.current.source !== 'custom' || loadedId.current !== s.current.id) return;
    const played = proof.current?.track ?? s.current;
    const incomplete = incompleteAudioError(played.duration, status.duration);
    if (!incomplete) return;
    wantsPlayback.current = false; attempt.current?.abort(); player.pause();
    dependencies.current.sources.cancelResolve(); dependencies.current.sources.invalidateResolvedTrack(played);
    const sourceId = proof.current?.sourceId;
    proof.current = null; loadedId.current = ''; setLoadedTrackId(''); setLoading(false); setPhase(''); setBuffering(false);
    handledError.current = s.current.id; setError(incomplete.message);
    if (sourceId) dependencies.current.sources.reportCheck(sourceId, 'playback', false, incomplete.message, played.platform);
  }, [status.duration, player]);
  useEffect(() => {
    // Handle the actual finish event, including the short pulse from native
    // decoders that may disappear before React renders the next clock tick.
    const listener = player.addListener('playbackStatusUpdate', event => {
      if ('soundPickTransition' in event) {
        const pending = staged.current, s = latest.current;
        if (!pending || pending.token !== event.soundPickTransition || pending.from !== s.current.id) return;
        staged.current = null;
        if (!mounted.current || expire(true)) return;
        const { song, played, media } = pending;
        const history = pushPlayHistory(s.historyIds, s.current.id, song.id);
        ended.current = false;
        if (priorityNextId.current === song.id) setNextTrackId(null);
        const controller = new AbortController();
        attempt.current?.abort(); attempt.current = controller;
        loadedId.current = song.id; lastPosition.current = 0;
        autoRetries.current = 0; handledError.current = ''; eventError.current = null;
        clock.current.reset(); stallMonitor.current.reset(); seekRevision.current++;
        latest.current = { ...s, current: song, historyIds: history, resumePosition: 0, status: event, loading: true, error: '' };
        setCurrent(song); setLoadedTrackId(song.id); setHistoryIds(history); setResumePosition(0);
        setSeekWarning(''); setBuffering(false); setError(''); setLoading(true); setPhase('正在缓冲…');
        setStreamInfo({ trackId: song.id, quality: media.quality, sourceName: media.sourceName, sourceId: media.sourceId, platform: media.platform });
        proof.current = { sourceId: media.sourceId, track: played, last: 0, advanced: 0, verified: false };
        player.updateLockScreenMetadata(lockScreenMetadata(song));
        dependencies.current.library.ensureTrack(song);
        // A transition can be followed immediately by a decoder error.
        // Confirm the new media before committing it to recent plays.
        const live = () => mounted.current && attempt.current === controller && !controller.signal.aborted &&
          loadedId.current === song.id && latest.current.current.id === song.id;
        const read = () => ({ ...player.currentStatus, error: eventError.current });
        void waitForPlayback(read, controller.signal, 'playing', 8000, played.duration,
          check => player.addListener('playbackStatusUpdate', check)).then(() => {
          if (!live()) return;
          latest.current.loading = false; lastPlayedId.current = song.id;
          setLoading(false); setPhase(''); dependencies.current.library.recordPlay(song.id); save();
        }, () => {
          if (!live() || !wantsPlayback.current || expire(false)) return;
          dependencies.current.sources.invalidateResolvedTrack(played);
          void start(song, undefined, 0, history, 1, [s.current.id]);
        });
        return;
      }
      if ('soundPickTrackCommand' in event) {
        if (!mounted.current || !latest.current.ready || !latest.current.queue.length || expire(false)) return;
        if (event.soundPickTrackCommand === 'next') next();
        if (event.soundPickTrackCommand === 'previous') previous();
        return;
      }
      if (!event.didJustFinish) {
        ended.current = false;
        if (event.playing && wantsPlayback.current && loadedId.current === latest.current.current.id) {
          if (expire(false)) return;
          const part = activeSegment.current;
          if (part && event.currentTime >= part.end && AppState.currentState !== 'active') rewind(part, false);
        }
        return;
      }
      if (ended.current || !wantsPlayback.current || latest.current.loading || loadedId.current !== latest.current.current.id) return;
      const s = latest.current;
      if (s.current.source === 'custom' && incompleteAudioError(proof.current?.track.duration ?? s.current.duration, event.duration)) return;
      ended.current = true;
      if (activeSegment.current) {
        if (!expire(false)) rewind(activeSegment.current, true);
        return;
      }
      const finishedGroup = s.playOnce && s.queue.at(-1)?.id === s.current.id && !priorityNextId.current;
      const expired = expire(true);
      if (expired || finishedGroup) {
        if (finishedGroup) { latest.current.playOnce = false; setPlayOnce(false); }
        if (!expired) cancel();
        // A manual play after the last note must start at the beginning.
        setResumePosition(0);
        loadedId.current = ''; setLoadedTrackId(''); setStreamInfo(null);
        latest.current.resumePosition = 0;
        save();
        return;
      }
      if (s.mode === 'repeat' && !priorityNextId.current) void start(s.current, undefined, 0, s.historyIds);
      else if (s.mode === 'order' && Platform.OS === 'android') {
        const song = upcomingTrack(s.queue, s.current.id, priorityNextId.current, true, s.playOnce);
        if (song) void start(song, undefined, 0, undefined, 0, [s.current.id]);
      } else next();
    });
    return () => listener.remove();
  }, [player, next, previous, start, expire, cancel, rewind, save, setNextTrackId]);
  const handleInterruption = useCallback((message: string) => {
    const s = latest.current;
    if (!wantsPlayback.current || s.loading || loadedId.current !== s.current.id || handledError.current === s.current.id) return;
    handledError.current = s.current.id;
    const played = proof.current?.track ?? s.current;
    if (played.source === 'custom') dependencies.current.sources.invalidateResolvedTrack(played);
    if (expire(false)) return;
    const elapsed = player.currentTime;
    const position = elapsed > 0 ? elapsed : lastPosition.current;
    if (autoRetries.current < 1) void start(s.current, s.queue, position, s.historyIds, 1);
    else {
      wantsPlayback.current = false;
      player.pause();
      loadedId.current = '';
      setLoadedTrackId('');
      setResumePosition(position);
      setError(message);
      if (proof.current) dependencies.current.sources.reportCheck(proof.current.sourceId, 'playback', false, message, played.platform);
    }
  }, [start, player, expire]);
  const inspectClock = useCallback((sample: Parameters<PlayingClock['frozen']>[0]) => {
    const s = latest.current;
    if (!wantsPlayback.current || s.loading || s.error || loadedId.current !== s.current.id) {
      clock.current.reset();
      return;
    }
    if (!clock.current.frozen(sample, performance.now())) return;
    // Queued native events may describe an earlier track or a delayed tick.
    // Confirm the *live* clock and intent immediately before restarting.
    const live = player.currentStatus;
    clock.current.reset();
    if (player.playing && live.playing && live.isLoaded && !live.isBuffering && !live.didJustFinish &&
        !live.error && Math.abs(live.currentTime - (sample.currentTime ?? -1)) < .05) {
      handleInterruption('播放进度停滞，请重试或切换音源。');
    }
  }, [player, handleInterruption]);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const listener = player.addListener('playbackStatusUpdate', inspectClock);
    return () => listener.remove();
  }, [player, inspectClock]);
  useEffect(() => {
    if (status.error) handleInterruption('音频播放中断，请重试或切换音源。');
  }, [status.error, handleInterruption]);
  useEffect(() => {
    stallMonitor.current.reset();
    const monitor = Platform.OS === 'web' ? enginePlaying : waiting;
    if (!monitor || loading || error || loadedTrackId !== current.id) {
      const timer = setTimeout(() => setBuffering(false), 0);
      return () => clearTimeout(timer);
    }
    const inspect = () => {
      const s = latest.current;
      const observed = player.currentStatus;
      if (Platform.OS === 'web') inspectClock(observed);
      const sample = Platform.OS === 'web' ? { ...observed, playing: player.playing, isBuffering: !observed.playing } : observed;
      const result = stallMonitor.current.sample(sample, wantsPlayback.current && !s.loading && !s.error && loadedId.current === s.current.id, performance.now());
      setBuffering(result.buffering);
      if (result.timedOut) handleInterruption('音频缓冲超时，请检查网络后重试。');
    };
    inspect();
    const timer = setInterval(inspect, 250);
    const listener = AppState.addEventListener('change', state => { if (state === 'active') inspect(); });
    const updates = Platform.OS === 'web' ? null : player.addListener('playbackStatusUpdate', event => {
      if (AppState.currentState !== 'active' && waitingForAudio(event)) inspect();
    });
    return () => { updates?.remove(); listener.remove(); clearInterval(timer); };
  }, [player, enginePlaying, waiting, loading, error, loadedTrackId, current.id, handleInterruption, inspectClock]);
  useEffect(() => {
    const p = proof.current;
    if (!p || p.verified || !enginePlaying) return;
    const delta = status.currentTime - p.last; p.last = status.currentTime;
    if (delta > 0 && delta <= 2.5) p.advanced += delta;
    if (p.advanced >= 1) { p.verified = true; dependencies.current.sources.reportCheck(p.sourceId, 'playback', true, `「${p.track.title}」音频进度已实际推进。`, p.track.platform); }
  }, [status.currentTime, enginePlaying]);
  // Only explicitly enabled device sharing publishes progress; receiving never changes playback.
  const lastShared = useRef(0);
  useEffect(() => {
    const s = latest.current;
    if (!sharePlayback || !ready || loadedId.current !== current.id || loading || status.error) return;
    if (status.playing && Date.now() - lastShared.current < 15000) return;
    lastShared.current = Date.now();
    publishPlayback({ trackId: current.id, position: status.currentTime, queueIds: s.queue.map(t => t.id), mode: s.mode });
  }, [sharePlayback, publishPlayback, current.id, ready, loading, status.currentTime, status.playing, status.error]);
  const resumeRemote = useCallback((snapshot: RemotePlayback) => {
    const lib = dependencies.current.library, track = lib.tracks.find(t => t.id === snapshot.trackId);
    if (!track) { lib.setNotice('这首歌尚未同步到此设备，请先同步音乐库。'); return; }
    setNextTrackId(null);
    if (snapshot.mode) setMode(snapshot.mode);
    setPlayOnce(false); stopSegment();
    const byId = new Map(lib.tracks.map(t => [t.id, t]));
    const tracks = snapshot.queueIds?.flatMap(id => byId.get(id) || []);
    void start(track, tracks?.length ? tracks : [track], Math.max(0, snapshot.position));
  }, [start, setNextTrackId, stopSegment]);
  const readPosition = useCallback(() => loadedId.current === latest.current.current.id ? player.currentTime : latest.current.resumePosition, [player]);
  const seek = useCallback((n: number) => {
    if (!Number.isFinite(n)) return;
    const s = latest.current, loaded = loadedId.current === s.current.id;
    const duration = loaded ? player.duration || s.current.duration : s.current.duration;
    const value = Math.max(0, Math.min(n, duration > 0 ? duration : n));
    const part = activeSegment.current;
    if (part && (value < part.start || value >= part.end)) stopSegment();
    lastPosition.current = value;
    latest.current.resumePosition = value;
    setResumePosition(value);
    if (proof.current) proof.current.last = value;
    const revision = ++seekRevision.current;
    if (loaded) void seekEngine(value).then(() => {
      if (mounted.current && revision === seekRevision.current) save();
    }).catch(() => {
      if (mounted.current && revision === seekRevision.current) dependencies.current.library.setNotice('暂时无法跳转到这个位置。');
    });
  }, [player, save, stopSegment, seekEngine]);
  const repeatSegment = useCallback((part: Segment) => {
    const s = latest.current, loaded = loadedId.current === s.current.id;
    if (!s.ready || !validSegment(part, loaded ? player.duration || s.current.duration : s.current.duration)) return;
    if (sleep?.kind === 'end') scheduleSleep(0);
    activeSegment.current = part;
    setSegment(part);
    if (!loaded && !s.loading) { void start(s.current, undefined, part.start, s.historyIds); return; }
    seek(part.start);
    if (loaded && !player.playing) { wantsPlayback.current = true; player.play(); }
  }, [player, sleep, scheduleSleep, start, seek]);
  const setVolume = useCallback((n: number) => { const value = Math.min(1, Math.max(0, n)); player.volume = value; setVolumeState(value); }, [player]);
  const removeFromQueue = useCallback((id: string) => {
    const s = latest.current, remaining = s.queue.filter(t => t.id !== id), wasPlaying = player.playing || s.loading;
    if (priorityNextId.current === id) setNextTrackId(null);
    if (!remaining.length) setPlayOnce(false);
    latest.current = { ...s, queue: remaining }; setQueue(remaining);
    if (id !== s.current.id) return;
    stopSegment(); cancel(); loadedId.current = ''; setLoadedTrackId(''); setStreamInfo(null); setResumePosition(0);
    const successor = remaining[Math.max(0, s.queue.findIndex(t => t.id === id)) % remaining.length];
    if (successor?.id === priorityNextId.current) setNextTrackId(null);
    latest.current = { ...latest.current, current: successor || s.current, resumePosition: 0, loading: false, error: '' }; setError('');
    if (successor) setCurrent(successor);
    if (successor && wasPlaying) void start(successor, remaining); else save();
  }, [player, start, cancel, save, setNextTrackId, stopSegment]);
  const addToQueue = useCallback((track: Track, placement: 'next' | 'end' = 'end') => {
    try {
      const s = latest.current, queue = queueTrack(s.queue, track, s.current.id, placement);
      if (queue === s.queue) { dependencies.current.library.setNotice('这首歌已经在播放队列中'); return; }
      dependencies.current.library.ensureTrack(track);
      if (placement === 'next' && track.id !== s.current.id) setNextTrackId(track.id);
      latest.current = { ...s, queue }; setQueue(queue);
      dependencies.current.library.setNotice(placement === 'next' ? `已设为下一首：${track.title}` : `已加入播放队列：${track.title}`);
    } catch (e) { dependencies.current.library.setNotice(e instanceof Error ? e.message : '暂时无法添加到队列。'); }
  }, [setNextTrackId]);
  const moveInQueue = useCallback((id: string, index: number) => {
    const s = latest.current, queue = moveQueueTrack(s.queue, id, index); latest.current = { ...s, queue }; setQueue(queue);
  }, []);
  const clearQueue = useCallback(() => {
    setNextTrackId(null); setPlayOnce(false); stopSegment();
    cancel(); loadedId.current = ''; setLoadedTrackId(''); setResumePosition(0); setStreamInfo(null); setError(''); setQueue([]);
    latest.current = { ...latest.current, queue: [], resumePosition: 0, loading: false, error: '' }; save();
    dependencies.current.library.setNotice('播放队列已清空，音乐已暂停');
  }, [cancel, save, setNextTrackId, stopSegment]);
  const value = useMemo(() => ({ islandLyrics, current, queue, nextTrackId, playing: (enginePlaying || waiting) && hasLoadedSong && !error, hasLoadedSong, loading, buffering, phase, error, ready, mode, volume, sleep, playOnce, segment, repeatSegment, stopSegment, playTrack, toggle, next, previous, seekWarning, readPosition, seek, setMode: changeMode, setVolume, removeFromQueue, setSleep, retry, cancel, releaseAudio, resumeRemote, overlay, playerTab, setPlayerTab, openLyrics, openPlayer, openAlbums, openQueue, closeOverlay, addToQueue, moveInQueue, clearQueue, streamInfo }), [islandLyrics, current, queue, nextTrackId, hasLoadedSong, enginePlaying, waiting, loading, buffering, phase, error, ready, mode, volume, sleep, playOnce, segment, repeatSegment, stopSegment, playTrack, toggle, next, previous, seekWarning, readPosition, seek, changeMode, setVolume, removeFromQueue, setSleep, retry, cancel, releaseAudio, resumeRemote, overlay, playerTab, setPlayerTab, openLyrics, openPlayer, openAlbums, openQueue, closeOverlay, addToQueue, moveInQueue, clearQueue, streamInfo]);
  // Separate the visible clock from engine events. Keep listeners and
  // persistence live, but do not repaint the entire lyrics panel off-screen.
  const displayedTime = hasLoadedSong ? status.currentTime || 0 : resumePosition;
  const duration = hasLoadedSong ? status.duration || current.duration : current.duration;
  const time = hiddenClock && enginePlaying ? (hiddenClock.id === current.id ? hiddenClock.time : 0) : displayedTime;
  const clockValue = useMemo(() => ({ time, duration }), [time, duration]);
  return <PlayerContext.Provider value={value}>
    <ClockContext.Provider value={clockValue}>
      <PlaybackLyricsContext.Provider value={lyrics}>{children}</PlaybackLyricsContext.Provider>
    </ClockContext.Provider>
  </PlayerContext.Provider>;
}
export function usePlayer() { const p = useContext(PlayerContext); if (!p) throw new Error('Missing PlayerProvider'); return p; }
export const usePlaybackClock = () => useContext(ClockContext);
