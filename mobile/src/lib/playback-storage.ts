import { utf8Bytes, type Track } from './model';
import type { PlayerSnapshot } from './playback';

export type Progress = Omit<PlayerSnapshot, 'queueIds' | 'queueTracks' | 'updatedAt'>;
type EncodedQueue = { tracks: Track[]; queue: Track[]; prefix: string; bytes: number };
type Checkpoint = { queue: EncodedQueue; progress: string; text: string };

/** Preserve one atomic v1 record. Reuse the large JSON fields between ticks. */
export class PlaybackStorage {
  private queue?: EncodedQueue;
  private last?: Checkpoint;
  private pending?: Checkpoint;
  private writing = false;

  constructor(private write: (text: string) => Promise<void>,
    private notify: (message: string) => void, private limit = 16 * 1024 * 1024) {}

  save(tracks: Track[], queue: Track[], state: Progress) {
    // Both arrays are updated immutably. A library change can make a formerly
    // queue-only track permanent (or vice versa), so both identities matter.
    if (this.queue?.tracks !== tracks || this.queue.queue !== queue) {
      const known = new Set(tracks.map(t => t.id));
      const queueTracks = queue.filter(t => !known.has(t.id));
      const fields = { queueIds: queue.map(t => t.id), ...(queueTracks.length ? { queueTracks } : {}) };
      const prefix = JSON.stringify(fields).slice(0, -1) + ',';
      this.queue = { queue, tracks, prefix, bytes: utf8Bytes(prefix) };
    }
    const progress = JSON.stringify(state);
    if (this.last?.queue === this.queue && this.last.progress === progress) return;
    const suffix = progress.slice(1, -1) + ',"updatedAt":' + Date.now() + '}';
    if (this.queue.bytes + utf8Bytes(suffix) > this.limit) {
      this.notify('播放队列资料过大，本次未保存。请减少队列歌曲后重试。');
      return;
    }
    const checkpoint = { queue: this.queue, progress, text: this.queue.prefix + suffix };
    this.last = checkpoint;
    // Keep at most the in-flight write and the latest full checkpoint.
    if (this.writing) this.pending = checkpoint;
    else void this.commit(checkpoint);
  }

  private async commit(checkpoint: Checkpoint) {
    this.writing = true;
    try {
      await this.write(checkpoint.text);
    } catch {
      if (this.last === checkpoint) {
        this.last = undefined;
        this.notify('播放进度未保存，请检查设备空间。');
      }
    } finally {
      this.writing = false;
      const next = this.pending;
      this.pending = undefined;
      if (next) void this.commit(next);
    }
  }
}
