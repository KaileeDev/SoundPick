import { useEffect, useState, useSyncExternalStore } from 'react';
import { Asset } from 'expo-asset';
import { EventEmitter, requireNativeModule } from 'expo-modules-core';

type NativeResult = void | Promise<void>;
type NativeAudio = {
  __expo_module_name__?: string;
  audioCreate(id: string, intervalMillis: number): NativeResult;
  audioReplace(id: string, uri: string, generation: number): NativeResult;
  audioPlay(id: string): NativeResult;
  audioPause(id: string): NativeResult;
  audioEconomy(id: string, enabled: boolean): NativeResult;
  audioVolume(id: string, volume: number): NativeResult;
  audioLockScreen(id: string, active: boolean, metadata: Record<string, string>): NativeResult;
  audioDispose(id: string): NativeResult;
  audioSeek(id: string, seconds: number, beforeMs: number, afterMs: number): Promise<boolean>;
  setAudioMode(): NativeResult;
};

export type AudioMode = {
  playsInSilentMode?: boolean;
  shouldPlayInBackground?: boolean;
  interruptionMode?: string;
};
export type AudioSource = number | string | { uri?: string } | null;
export type AudioPlayerOptions = { updateInterval?: number };
export type AudioMetadata = { title?: string; artist?: string; albumTitle?: string };
export type AudioStatus = Readonly<{
  id: string;
  generation: number;
  currentTime: number;
  duration: number;
  isLoaded: boolean;
  playing: boolean;
  didJustFinish: boolean;
  soundPickInterrupted?: boolean;
  soundPickRouteLost?: boolean;
  isBuffering: boolean;
  timeControlStatus: 'playing' | 'paused' | 'waitingToPlayAtSpecifiedRate';
  error: string | null;
}>;
type NativeStatus = Partial<AudioStatus>;
type Subscription = { remove(): void };

const native = requireNativeModule<NativeAudio>('YinxinleLegacy');
const emitter = new EventEmitter(native);
let sequence = 0;
const finiteTime = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
const initialStatus = (id: string, generation: number): AudioStatus => Object.freeze({
  id, generation, currentTime: 0, duration: 0, isLoaded: false, playing: false,
  didJustFinish: false, isBuffering: false, timeControlStatus: 'paused', error: null,
});

/** SDK 51 adapter. Snapshots change only when a status field changes. */
export class LegacyAudioPlayer {
  readonly id = `legacy-audio-${Date.now()}-${++sequence}`;
  private generation = 0;
  private snapshot = initialStatus(this.id, this.generation);
  private subscription: Subscription | null = null;
  private mounted = false;
  private lockScreenActive = false;
  private level = 1;
  private seekSequence = 0;
  private listeners = new Set<(status: AudioStatus) => void>();
  private subscribers = new Set<() => void>();
  private interval: number;

  constructor(options: AudioPlayerOptions = {}) {
    const interval = options.updateInterval ?? 500;
    this.interval = Number.isFinite(interval) ? Math.min(10000, Math.max(100, interval)) : 500;
  }

  /** Called by the hook after commit, so discarded React renders allocate no native players. */
  mount() {
    if (this.mounted) return;
    this.mounted = true;
    this.subscription = emitter.addListener<NativeStatus>('audioStatus', event => {
      if (!this.mounted || event.id !== this.id || event.generation !== this.generation) return;
      this.publish({
        id: this.id, generation: this.generation,
        currentTime: finiteTime(event.currentTime), duration: finiteTime(event.duration),
        isLoaded: event.isLoaded === true, playing: event.playing === true,
        soundPickInterrupted: event.soundPickInterrupted === true, soundPickRouteLost: event.soundPickRouteLost === true,
        didJustFinish: event.didJustFinish === true, isBuffering: event.isBuffering === true,
        timeControlStatus: event.timeControlStatus ?? (event.playing ? 'playing' :
          event.isBuffering ? 'waitingToPlayAtSpecifiedRate' : 'paused'),
        error: typeof event.error === 'string' && event.error ? event.error.slice(0, 1024) : null,
      });
    });
    this.invoke(() => native.audioCreate(this.id, this.interval));
    this.invoke(() => native.audioVolume(this.id, this.level));
  }

  private publish(next: AudioStatus) {
    const previous = this.snapshot;
    if (previous.generation === next.generation && previous.currentTime === next.currentTime &&
      previous.duration === next.duration && previous.isLoaded === next.isLoaded && previous.playing === next.playing &&
      !next.soundPickRouteLost && !!previous.soundPickRouteLost === !!next.soundPickRouteLost &&
      !!previous.soundPickInterrupted === !!next.soundPickInterrupted && previous.didJustFinish === next.didJustFinish && previous.isBuffering === next.isBuffering &&
      previous.timeControlStatus === next.timeControlStatus && previous.error === next.error) return;
    this.snapshot = Object.freeze(next);
    this.listeners.forEach(listener => listener(this.snapshot));
    this.subscribers.forEach(subscriber => subscriber());
  }

  private fail(error: unknown, generation = this.generation) {
    if (!this.mounted || generation !== this.generation) return;
    this.publish({ ...this.snapshot, isLoaded: false, playing: false, isBuffering: false, timeControlStatus: 'paused',
      error: (error instanceof Error ? error.message : String(error || '音频操作失败')).slice(0, 1024) });
  }

  private invoke(operation: () => NativeResult, generation = this.generation) {
    try { void Promise.resolve(operation()).catch(error => this.fail(error, generation)); }
    catch (error) { this.fail(error, generation); }
  }

  readonly subscribe = (callback: () => void) => { this.subscribers.add(callback); return () => { this.subscribers.delete(callback); }; };
  readonly getSnapshot = () => this.snapshot;
  get currentStatus() { return this.snapshot; }
  get currentTime() { return this.snapshot.currentTime; }
  get duration() { return this.snapshot.duration; }
  get isLoaded() { return this.snapshot.isLoaded; }
  get playing() { return this.snapshot.playing; }
  get volume() { return this.level; }
  set volume(value: number) {
    if (!Number.isFinite(value)) return;
    this.level = Math.min(1, Math.max(0, value));
    if (this.mounted) this.invoke(() => native.audioVolume(this.id, this.level));
  }
  getStatus() { return this.snapshot; }

  addListener(event: 'playbackStatusUpdate', listener: (status: AudioStatus) => void): Subscription {
    if (event !== 'playbackStatusUpdate') throw new Error('不支持的音频事件');
    this.listeners.add(listener);
    return { remove: () => { this.listeners.delete(listener); } };
  }

  replace(source: AudioSource) {
    this.lockScreenActive = false;
    const generation = ++this.generation;
    ++this.seekSequence;
    this.publish(initialStatus(this.id, generation));
    if (!this.mounted) return;
    // Stop the old native item before an Asset download can yield to another replacement.
    if (typeof source === 'number') {
      this.invoke(() => native.audioReplace(this.id, '', generation), generation);
      void (async () => {
        const asset = Asset.fromModule(source);
        await asset.downloadAsync();
        if (!this.mounted || generation !== this.generation) return;
        const uri = asset.localUri || asset.uri;
        if (!uri) throw new Error('原创试听音频无法读取');
        this.invoke(() => native.audioReplace(this.id, uri, generation), generation);
      })().catch(error => this.fail(error, generation));
    } else {
      const uri = typeof source === 'string' ? source : source?.uri || '';
      this.invoke(() => native.audioReplace(this.id, uri, generation), generation);
    }
  }

  setSoundPickEconomy(enabled: boolean) {
    if (this.mounted) this.invoke(() => native.audioEconomy(this.id, enabled));
  }

  play() {
    if (!this.mounted) return;
    this.publish({ ...this.snapshot, didJustFinish: false, soundPickInterrupted: false, soundPickRouteLost: false });
    this.invoke(() => native.audioPlay(this.id));
  }

  pause() {
    if (!this.mounted) return;
    this.publish({ ...this.snapshot, playing: false, isBuffering: false, timeControlStatus: 'paused', soundPickInterrupted: false, soundPickRouteLost: false });
    this.invoke(() => native.audioPause(this.id));
  }

  async seekTo(seconds: number, toleranceBeforeMs = 0, toleranceAfterMs = 0): Promise<void> {
    if (!this.mounted || !Number.isFinite(seconds)) throw new Error('音频尚未准备好，暂时无法跳转');
    const generation = this.generation, request = ++this.seekSequence;
    const target = this.duration > 0 ? Math.min(this.duration, Math.max(0, seconds)) : Math.max(0, seconds);
    const finished = await native.audioSeek(this.id, target, finiteTime(toleranceBeforeMs), finiteTime(toleranceAfterMs));
    if (!this.mounted || generation !== this.generation || request !== this.seekSequence || finished !== true) throw new Error('音频跳转已取消');
    // Native emits the measured position. Do not replace it with a guessed target.
  }

  setActiveForLockScreen(active: boolean, metadata: AudioMetadata = {}) {
    if (!this.mounted) return;
    this.lockScreenActive = active;
    const safe: Record<string, string> = {};
    for (const key of ['title', 'artist', 'albumTitle'] as const) {
      if (typeof metadata[key] === 'string') safe[key] = metadata[key]!.slice(0, 512);
    }
    this.invoke(() => native.audioLockScreen(this.id, active, safe));
  }

  updateLockScreenMetadata(metadata: AudioMetadata) {
    if (this.lockScreenActive) this.setActiveForLockScreen(true, metadata);
  }

  remove() {
    if (!this.mounted) return;
    this.mounted = false;
    this.lockScreenActive = false;
    ++this.generation; ++this.seekSequence;
    this.subscription?.remove(); this.subscription = null;
    // PlayerProvider saves progress during its own cleanup after this hook's cleanup.
    this.snapshot = Object.freeze({ ...this.snapshot, generation: this.generation, isLoaded: false, playing: false, isBuffering: false, timeControlStatus: 'paused' });
    // Unmount errors cannot update an unmounted React tree.
    try { void Promise.resolve(native.audioDispose(this.id)).catch(() => {}); } catch { /* already disposed */ }
  }
}

export type AudioPlayer = LegacyAudioPlayer;

export function useAudioPlayer(source: AudioSource = null, options: AudioPlayerOptions = {}) {
  const [player] = useState(() => new LegacyAudioPlayer(options));
  const sourceURI = source !== null && typeof source === 'object' ? source.uri : source;
  useEffect(() => { player.mount(); return () => player.remove(); }, [player]);
  useEffect(() => { player.replace(sourceURI ?? null); }, [player, sourceURI]);
  return player;
}

export function useAudioPlayerStatus(player: LegacyAudioPlayer): AudioStatus {
  return useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);
}

export async function setAudioModeAsync(_options: AudioMode = {}): Promise<void> {
  // This music-only native module always uses the playback session profile.
  await native.setAudioMode();
}
