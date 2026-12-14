import { isId, isRecord, Track, utf8Bytes } from './model';
export type PlayMode = 'order' | 'repeat' | 'shuffle';
export type PlayerSnapshot = { version: 1; currentId: string; queueIds: string[]; queueTracks?: Track[]; playOnce?: true; position: number; mode: PlayMode; volume: number; historyIds: string[]; lastPlayedId?: string | null; nextTrackId?: string | null; updatedAt: number };
export type RemotePlayback = { trackId: string; position: number; queueIds?: string[]; mode?: PlayMode };
export function decodePlayerSnapshot(raw: string | null, tracks: Track[], deleted: ReadonlySet<string> = new Set(), savedPosition?: string | null): PlayerSnapshot | null {
  if (!raw || raw.length > 16 * 1024 * 1024) return null;
  try {
    if (utf8Bytes(raw) > 16 * 1024 * 1024) return null;
    const s = JSON.parse(raw);
    if (!s || typeof s !== 'object' || Array.isArray(s) || s.queueTracks !== undefined && (!Array.isArray(s.queueTracks) || s.queueTracks.length > 10000)) return null;
    const queueTracks: Track[] = (s.queueTracks ?? []).filter((track: Track) => track && !deleted.has(track.id) && isRecord({ id: `track:${track.id}`, kind: 'track', data: track, updatedAt: 0, deleted: false }));
    const known = new Set<string>();
    for (const track of tracks) if (!deleted.has(track.id)) known.add(track.id);
    for (const track of queueTracks) known.add(track.id);
    if (s.version !== 1 || !isId(s.currentId) || !known.has(s.currentId) || !Array.isArray(s.queueIds) || s.queueIds.length > 10000 || !s.queueIds.every(isId) || !Array.isArray(s.historyIds) || !s.historyIds.every(isId) || !['order', 'repeat', 'shuffle'].includes(s.mode) || !Number.isFinite(s.position) || s.position < 0 || !Number.isFinite(s.volume) || s.volume < 0 || s.volume > 1) return null;
    if (savedPosition && savedPosition.length <= 512 && typeof s.revision === 'string' && s.revision) {
      try {
        const tick = JSON.parse(savedPosition);
        if (tick?.revision === s.revision && Number.isFinite(tick.position) && tick.position >= 0 &&
            tick.position <= 86400 && Number.isFinite(tick.updatedAt)) {
          s.position = tick.position;
          s.updatedAt = tick.updatedAt;
        }
      } catch { /* A corrupt position must not invalidate a complete queue. */ }
    }
    return { version: 1, currentId: s.currentId, queueIds: [...new Set<string>(s.queueIds)].filter(id => known.has(id)), ...(queueTracks.length ? { queueTracks } : {}), ...(s.playOnce === true && s.mode === 'order' && s.queueIds.includes(s.currentId) ? { playOnce: true } : {}), position: Math.min(s.position, 86400), mode: s.mode, volume: s.volume, historyIds: s.historyIds.filter((id: string) => known.has(id)).slice(-100), lastPlayedId: s.lastPlayedId === undefined ? s.currentId : isId(s.lastPlayedId) && known.has(s.lastPlayedId) ? s.lastPlayedId : null, nextTrackId: isId(s.nextTrackId) && s.nextTrackId !== s.currentId && known.has(s.nextTrackId) && s.queueIds.includes(s.nextTrackId) ? s.nextTrackId : null, updatedAt: Number.isFinite(s.updatedAt) ? s.updatedAt : 0 };
  } catch { return null; }
}
export function pushPlayHistory(history: string[], from: string, to: string): string[] {
  return from === to || history.at(-1) === from ? history : [...history, from].slice(-100);
}
export function previousPlayed(history: string[], currentId: string, tracks: Track[]): { track: Track; history: string[] } | null {
  const known = new Map(tracks.map(t => [t.id, t]));
  for (let i = history.length - 1; i >= 0; i--) {
    const track = known.get(history[i]);
    if (track && track.id !== currentId) return { track, history: history.slice(0, i) };
  }
  return null;
}
export function abortedPlayback(): Error { const e = new Error('播放请求已取消'); e.name = 'AbortError'; return e; }
export type PlaybackStatus = { isLoaded: boolean; error?: string | null; playing?: boolean; isBuffering?: boolean; timeControlStatus?: string; currentTime?: number; duration?: number };
export class IncompleteAudioError extends Error {}
/** Compare decoder metadata with the selected recording, not an absolute minimum length. */
export function incompleteAudioError(expected: number, actual: number | undefined): IncompleteAudioError | null {
  if (!Number.isFinite(expected) || expected < 90 || !Number.isFinite(actual) || actual! <= 0 || actual! >= expected * .75 || expected - actual! <= 30) return null;
  return new IncompleteAudioError(`音源只返回 ${Math.round(actual!)} 秒，歌曲标注 ${Math.round(expected)} 秒，疑似试听或不完整音频，已停止播放。请切换音源。`);
}

// Android drops isLoaded during a rebuffer. iOS may report an empty
// buffer even when paused. A waiting transport still intends to play.
export function waitingForAudio(status: PlaybackStatus): boolean {
  return !!status.isBuffering && (status.playing === true || status.timeControlStatus === 'waitingToPlayAtSpecifiedRate');
}

/** Some decoders keep their buffering flag set even while the audio clock advances. */
export class PlaybackStallMonitor {
  private lastPosition: number | undefined;
  private lastProgress = 0;
  private waiting = false;
  reset() { this.lastPosition = undefined; this.waiting = false; }
  sample(status: PlaybackStatus, active: boolean, now: number) {
    if (!active || status.error || !waitingForAudio(status)) {
      this.reset(); return { buffering: false, timedOut: false };
    }
    const position = status.currentTime ?? 0;
    if (!this.waiting || this.lastPosition === undefined || Math.abs(position - this.lastPosition) >= .05) {
      this.lastPosition = position; this.lastProgress = now; this.waiting = true;
    }
    const stalled = now - this.lastProgress;
    return { buffering: stalled >= 750, timedOut: stalled >= 8000 };
  }
}

type SubscribeStatus = (check: () => void) => { remove: () => void };

export function waitForPlayback(read: () => PlaybackStatus, signal: AbortSignal, phase: 'loaded' | 'playing',
  timeout = 12000, expectedDuration = 0, subscribe?: SubscribeStatus): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = performance.now() + timeout;
    let lastPosition: number | undefined, advanced = 0;
    let subscription: ReturnType<SubscribeStatus> | undefined, done = false;
    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      subscription?.remove();
      if (error) reject(error); else resolve();
    };
    const abort = () => finish(abortedPlayback());
    const check = () => {
      if (done) return;
      try {
        if (signal.aborted) return abort();
        const status = read();
        if (status.error) return finish(new Error('音频加载失败，请重试或切换音源。'));
        const incomplete = incompleteAudioError(expectedDuration, status.duration);
        if (incomplete) return finish(incomplete);
        if (Number.isFinite(status.currentTime)) {
          const position = status.currentTime!;
          const delta = lastPosition === undefined ? 0 : position - lastPosition;
          // A seek, replay or stale paused sample must not prove playback.
          if (status.playing === false || status.timeControlStatus === 'paused' || delta < 0 || delta > 2) advanced = 0;
          else if (delta > 0) advanced += delta;
          lastPosition = position;
        }
        const durationKnown = expectedDuration < 90 || Number.isFinite(status.duration) && status.duration! > 0;
        if (status.isLoaded && durationKnown && (phase === 'loaded' || (status.timeControlStatus !== 'paused' && ((status.playing && !status.isBuffering) || advanced >= .15)))) return finish();
        if (performance.now() >= deadline) finish(new Error('音频缓冲超时，请检查网络后重试。'));
      } catch (e) { finish(e instanceof Error ? e : new Error('无法读取播放状态。')); }
    };
    check();
    if (done) return;
    signal.addEventListener('abort', abort, { once: true });
    // Native events remain immediate. When they are available, back off
    // redundant probes while waiting for a slow source. Never slide the deadline.
    try {
      subscription = subscribe?.(check);
      if (done) subscription?.remove();
    } catch { /* Some engines only support polling. */ }
    let delay = 100;
    const schedule = () => {
      if (done) return;
      timer = setTimeout(() => {
        check();
        if (subscription) delay = Math.min(500, delay * 2);
        schedule();
      }, Math.max(1, Math.min(delay, deadline - performance.now())));
    };
    schedule();
  });
}

/** A ready decoder can stop advancing without ever reporting buffering.
 * Require independent, timely samples. A suspended JS thread is not evidence
 * that the underlying audio clock stopped. All times except position are ms. */
export class PlayingClock {
  private anchor?: number;
  private since = 0;
  private sampledAt = 0;
  private repeats = 0;

  reset() { this.anchor = undefined; }

  frozen(status: PlaybackStatus, now: number) {
    const position = status.currentTime;
    if (!status.playing || !status.isLoaded || status.isBuffering || status.error ||
        status.timeControlStatus === 'paused' || position == null || !Number.isFinite(position)) {
      this.reset(); return false;
    }
    if (this.anchor === undefined || position < this.anchor || position - this.anchor >= .05 ||
        now < this.sampledAt || now - this.sampledAt > 4000) {
      this.anchor = position;
      this.since = this.sampledAt = now;
      this.repeats = 0;
      return false;
    }
    if (now - this.sampledAt >= 200) {
      this.sampledAt = now;
      this.repeats++;
    }
    return this.repeats >= 3 && now - this.since >= 6000;
  }
}

export function progressSaveInterval(background: boolean, playing: boolean) {
  return background && playing ? 10000 : 5000;
}

// A timed sleep may last an hour. Use normal native progress resolution
// only near its deadline. Expiry itself is still checked on every event.
export function canSlowProgress(state: string, precise: boolean, deadline: number | null, now: number) {
  return state === 'background' && !precise && (deadline === null || deadline - now > 12000);
}
