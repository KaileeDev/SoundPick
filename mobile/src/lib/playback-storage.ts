import { utf8Bytes, type Track } from './model';
import type { PlayerSnapshot } from './playback';

export type Progress = Omit<PlayerSnapshot, 'queueIds' | 'queueTracks' | 'updatedAt'>;
type PositionStore = { id: () => string; write: (text: string) => Promise<void> };
type EncodedQueue = { tracks: Track[]; queue: Track[]; prefix: string; bytes: number; serial: number };
type Stamp = { serial: number; fields: string; position: number; periodic: boolean };
type Checkpoint = { stamp: Stamp; queue: EncodedQueue; updatedAt: number };

// A v1 snapshot remains independently readable. Large native queues can use
// a small position record between full saves. Never apply it to another save.
export class PlaybackStorage {
  private queue?: EncodedQueue;
  private serial = 0;
  private last?: Stamp;
  private committed?: { serial: number; fields: string; revision: string };
  private pending?: Checkpoint;
  private writing = false;

  constructor(private write: (text: string) => Promise<void>,
    private notify: (message: string) => void, private limit = 16 * 1024 * 1024,
    private positions?: PositionStore) {}

  save(tracks: Track[], queue: Track[], state: Progress, periodic = false) {
    if (this.queue?.tracks !== tracks || this.queue.queue !== queue) {
      const known = new Set<string>();
      for (const track of tracks) known.add(track.id);
      const queueTracks = queue.filter(t => !known.has(t.id));
      const fields = { queueIds: queue.map(t => t.id), ...(queueTracks.length ? { queueTracks } : {}) };
      const prefix = JSON.stringify(fields).slice(0, -1) + ',';
      const bytes = utf8Bytes(prefix);
      if (bytes > this.limit) {
        this.notify('播放队列资料过大，本次未保存。请减少队列歌曲后重试。');
        return;
      }
      this.queue = { queue, tracks, prefix, bytes, serial: ++this.serial };
    }
    const { position, ...rest } = state;
    const fields = JSON.stringify(rest);
    const serial = this.queue.serial;
    const last = this.last;
    if (last?.serial === serial && last.fields === fields && last.position === position &&
        (periodic || !last.periodic)) return;
    const stamp = { serial, fields, position, periodic };
    // Keep the latest intent behind a slow write. Construct the full string
    // only at commit time, and retain no completed record or old queue in last.
    this.last = stamp;
    const checkpoint = { stamp, queue: this.queue, updatedAt: Date.now() };
    if (this.writing) this.pending = checkpoint;
    else void this.commit(checkpoint);
  }

  private async commit({ stamp, queue, updatedAt }: Checkpoint) {
    this.writing = true;
    const { serial, fields, position, periodic } = stamp;
    try {
      const base = this.committed;
      if (periodic && this.positions && base?.serial === serial && base.fields === fields) {
        await this.positions.write(JSON.stringify({ revision: base.revision, position, updatedAt }));
        return;
      }
      const detail = fields.slice(1, -1) + ',"position":' + JSON.stringify(position) + ',"updatedAt":' + updatedAt;
      if (queue.bytes + utf8Bytes(detail) + 1 > this.limit) {
        if (this.last === stamp) this.last = undefined;
        this.notify('播放队列资料过大，本次未保存。请减少队列歌曲后重试。');
        return;
      }
      // Only opt in when there is room for the revision without reducing
      // the v1 size limit. Small snapshots still use a single key.
      const revision = this.positions && queue.bytes >= 32768 ? this.positions.id() : '';
      const extra = revision ? ',"revision":' + JSON.stringify(revision) : '';
      const tagged = !!revision && queue.bytes + utf8Bytes(detail + extra) + 1 <= this.limit;
      this.committed = undefined;
      await this.write(queue.prefix + detail + (tagged ? extra : '') + '}');
      if (tagged) this.committed = { serial, fields, revision };
      stamp.periodic = false;
    } catch {
      if (this.last === stamp) {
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
