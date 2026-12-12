import { isId, isRecord, Track } from './model';
import { safeSourceMessage } from './source-diagnostics';

export type DownloadJob = { id: string; track: Track; state: 'queued' | 'downloading' | 'paused' | 'failed' | 'completed'; received: number; total: number; error: string; addedAt: number };
export type DownloadSnapshot = { ready: boolean; error: string; jobs: DownloadJob[] };
type Storage = { getItem: (key: string) => Promise<string | null>; setItem: (key: string, value: string) => Promise<void> };
type Resolved = { url: string; quality?: string; sourceName?: string };
export type DownloadDependencies = { storage: Storage; resolve: (track: Track, signal: AbortSignal) => Promise<Resolved>; transfer: (url: string, signal: AbortSignal, progress: (received: number, total: number) => void) => Promise<{ bytes: Uint8Array; mime: string }>; save: (track: Track, bytes: Uint8Array, mime: string, resolved: Resolved, signal: AbortSignal) => Promise<void> };
const KEY = 'yinxinle.downloads.v1';
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error('下载已暂停'));
    if (signal.aborted) { promise.catch(() => {}); abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
export function decodeDownloadJobs(raw: string | null): DownloadJob[] {
  if (!raw) return [];
  let value; try { value = JSON.parse(raw); } catch { throw new Error('下载队列读取失败，已保存的音乐不受影响。'); }
  if (value?.version !== 1 || !Array.isArray(value.jobs) || value.jobs.length > 100) throw new Error('下载队列读取失败，已保存的音乐不受影响。');
  const ids = new Set<string>();
  return value.jobs.map((job: DownloadJob) => {
    if (!job || !isId(job.id) || ids.has(job.id) || job.id !== job.track?.id || !['url', 'custom'].includes(job.track.source) || !isRecord({ id: `track:${job.id}`, kind: 'track', deleted: false, updatedAt: 0, data: job.track }) || !['queued', 'downloading', 'paused', 'failed', 'completed'].includes(job.state)) throw new Error('下载队列包含无效记录，已保存的音乐不受影响。');
    ids.add(job.id);
    return { id: job.id, track: job.track, state: ['queued', 'downloading'].includes(job.state) ? 'paused' : job.state, received: job.state === 'completed' && Number.isFinite(job.received) ? job.received : 0, total: job.state === 'completed' && Number.isFinite(job.total) ? job.total : 0, error: typeof job.error === 'string' ? safeSourceMessage(job.error).slice(0, 300) : '', addedAt: Number.isFinite(job.addedAt) ? job.addedAt : 0 };
  });
}
/** One transfer at a time. No automatic restart after reopening; incomplete bytes never count as offline. */
export class DownloadQueue {
  private snapshot: DownloadSnapshot = { ready: false, error: '', jobs: [] };
  private listeners = new Set<() => void>(); private writes = Promise.resolve(); private active: { id: string; controller: AbortController } | null = null;
  private disposed = false; private writable = false; private generation = 0;
  constructor(private deps: DownloadDependencies) {}
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private emit(jobs: DownloadJob[], persist = true) {
    this.snapshot = { ...this.snapshot, jobs }; this.listeners.forEach(fn => fn());
    if (persist && this.writable) {
      const text = JSON.stringify({ version: 1, jobs });
      this.writes = this.writes.then(() => this.deps.storage.setItem(KEY, text)).then(() => { if (this.snapshot.error === '下载状态尚未保存，请检查设备空间。') { this.snapshot = { ...this.snapshot, error: '' }; this.listeners.forEach(fn => fn()); } }).catch(() => { this.snapshot = { ...this.snapshot, error: '下载状态尚未保存，请检查设备空间。' }; this.listeners.forEach(fn => fn()); });
    }
  }
  async init() {
    const ticket = ++this.generation;
    this.active?.controller.abort(); this.writable = false; this.disposed = false;
    const previous = this.snapshot.jobs.map(j => ['queued', 'downloading'].includes(j.state) ? { ...j, state: 'paused' as const, received: 0, total: 0 } : j);
    this.snapshot = { ready: false, error: '', jobs: previous }; this.emit(previous, false);
    try { await this.writes; const jobs = decodeDownloadJobs(await this.deps.storage.getItem(KEY)); if (this.disposed || ticket !== this.generation) return; this.writable = true; this.snapshot = { ready: true, error: '', jobs }; this.emit(jobs, false); }
    catch (error) { if (!this.disposed && ticket === this.generation) { this.snapshot = { ready: true, error: error instanceof Error ? error.message : '下载队列无法读取。', jobs: previous }; this.emit(previous, false); } }
  }
  enqueue(track: Track) {
    if (!this.snapshot.ready || !this.writable) throw new Error('下载队列尚未就绪，请先在离线管理中重试读取。');
    if (!['url', 'custom'].includes(track.source)) return;
    if (this.snapshot.jobs.some(j => j.id === track.id)) return;
    if (this.snapshot.jobs.length >= 100) throw new Error('下载队列最多保留 100 项，请先移除已完成的记录。');
    this.emit([...this.snapshot.jobs, { id: track.id, track, state: 'queued', received: 0, total: 0, error: '', addedAt: Date.now() }]); void this.run();
  }
  retry(id: string) {
    if (!this.writable) return;
    this.emit(this.snapshot.jobs.map(j => j.id === id && !['downloading', 'queued'].includes(j.state) ? { ...j, state: 'queued', error: '', received: 0, total: 0 } : j)); void this.run();
  }
  pause(id: string) {
    this.emit(this.snapshot.jobs.map(j => j.id === id && ['downloading', 'queued'].includes(j.state) ? { ...j, state: 'paused', received: 0, total: 0 } : j));
    if (this.active?.id === id) this.active.controller.abort();
  }
  remove(id: string) { if (!this.writable) return; this.emit(this.snapshot.jobs.filter(j => j.id !== id)); if (this.active?.id === id) this.active.controller.abort(); }
  invalidate(ids: string[]) { const removed = new Set(ids); for (const id of ids) if (this.active?.id === id) this.active.controller.abort(); this.emit(this.snapshot.jobs.map(j => removed.has(j.id) ? { ...j, state: 'paused', received: 0, total: 0, error: '' } : j)); }
  dispose() { this.disposed = true; this.writable = false; this.generation++; this.active?.controller.abort(); this.listeners.clear(); }
  private async run() {
    if (this.active || this.disposed || !this.writable || !this.snapshot.ready) return;
    const job = this.snapshot.jobs.find(j => j.state === 'queued'); if (!job) return;
    const ticket = { id: job.id, controller: new AbortController() }; this.active = ticket;
    const live = () => !this.disposed && !ticket.controller.signal.aborted && this.snapshot.jobs.some(j => j.id === job.id && j.state === 'downloading');
    const patch = (data: Partial<DownloadJob>, persist = true) => this.emit(this.snapshot.jobs.map(j => j.id === job.id ? { ...j, ...data } : j), persist);
    patch({ state: 'downloading', error: '' });
    try {
      const resolved = await abortable(this.deps.resolve(job.track, ticket.controller.signal), ticket.controller.signal); if (!live()) return;
      const result = await abortable(this.deps.transfer(resolved.url, ticket.controller.signal, (received, total) => { if (live()) patch({ received, total }, false); }), ticket.controller.signal);
      if (!live()) return;
      await this.deps.save(job.track, result.bytes, result.mime, resolved, ticket.controller.signal);
      if (live()) patch({ state: 'completed', received: result.bytes.length, total: result.bytes.length });
    } catch (error) { if (live()) patch({ state: 'failed', received: 0, total: 0, error: error instanceof Error ? safeSourceMessage(error).slice(0, 300) : '下载失败，可重试。' }); }
    finally { if (this.active === ticket) this.active = null; if (!this.disposed) void this.run(); }
  }
}
