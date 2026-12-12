import { MAX_LYRIC_BYTES, normalizeLyricOffset, parseLrc } from './lyrics';
import { isId, utf8Bytes } from './model';

export const LYRICS_STORAGE_KEY = 'yinxinle.lyrics.v1';
export type StoredLyrics = { offset: number; local?: { text: string; name: string }; remote?: { text: string; source: string; at: number } };
type Storage = { getItem: (key: string) => Promise<string | null>; setItem: (key: string, value: string) => Promise<void> };
const MAX_CACHE_ENTRIES = 80;
const MAX_STORAGE_BYTES = 8 * 1024 * 1024;
const empty = (): StoredLyrics => ({ offset: 0 });
const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

function decode(raw: string | null): Record<string, StoredLyrics> {
  if (raw === null) return {};
  if (utf8Bytes(raw) > MAX_STORAGE_BYTES) throw new Error('歌词缓存超出容量，已保留原数据。');
  let payload: Record<string, unknown>;
  try { payload = object(JSON.parse(raw)); } catch { throw new Error('歌词缓存无法读取，已保留原数据。'); }
  if (payload.version !== 1 || !payload.entries || typeof payload.entries !== 'object' || Array.isArray(payload.entries)) throw new Error('歌词缓存格式无法识别，已保留原数据。');
  const entries: Record<string, StoredLyrics> = {};
  let count = 0;
  for (const [id, value] of Object.entries(payload.entries)) {
    if (!isId(id)) continue;
    const item = object(value), next: StoredLyrics = { offset: normalizeLyricOffset(typeof item.offset === 'number' ? item.offset : 0) };
    const local = object(item.local), remote = object(item.remote);
    if (typeof local.text === 'string' && utf8Bytes(local.text) <= MAX_LYRIC_BYTES) {
      try { parseLrc(local.text); next.local = { text: local.text, name: typeof local.name === 'string' ? local.name.slice(0, 120) : '本地歌词.lrc' }; } catch { /* A damaged entry cannot break other songs. */ }
    }
    if (typeof remote.text === 'string' && typeof remote.source === 'string' && Number.isSafeInteger(remote.at) && (remote.at as number) >= 0 && utf8Bytes(remote.text) <= MAX_LYRIC_BYTES) {
      try { parseLrc(remote.text); next.remote = { text: remote.text, source: remote.source.slice(0, 80), at: remote.at as number }; } catch { /* Retry a damaged platform cache entry from the network. */ }
    }
    entries[id] = next;
    if (++count >= 10_000) break;
  }
  return entries;
}

/** Device-local lyrics and offsets. Writes serialize, and a failed write never replaces the previous snapshot. */
export class LyricsRepository {
  private entries: Record<string, StoredLyrics> = {};
  private loaded: Promise<void> | undefined;
  private writes = Promise.resolve();
  constructor(private readonly storage: Storage) {}
  private load() {
    // Coalesce concurrent reads, but allow a fresh attempt after a storage error.
    return this.loaded ??= this.storage.getItem(LYRICS_STORAGE_KEY).then(raw => {
      this.entries = decode(raw);
    }).catch(error => {
      this.loaded = undefined;
      throw error;
    });
  }
  async get(id: string): Promise<StoredLyrics> {
    if (!isId(id)) throw new Error('歌曲标识无效。');
    await this.writes; await this.load();
    const saved = Object.hasOwn(this.entries, id) ? this.entries[id] : empty();
    return { ...saved, ...(saved.local ? { local: { ...saved.local } } : {}), ...(saved.remote ? { remote: { ...saved.remote } } : {}) };
  }
  private change(id: string, update: (previous: StoredLyrics) => StoredLyrics) {
    if (!isId(id)) return Promise.reject(new Error('歌曲标识无效。'));
    const operation = this.writes.then(async () => {
      await this.load();
      const next = { ...this.entries, [id]: update(Object.hasOwn(this.entries, id) ? this.entries[id] : empty()) };
      // Evict platform text before user-imported LRC or offsets. Never silently discard local files.
      const evictable = Object.entries(next).filter(([key, item]) => key !== id && item.remote).sort(([, a], [, b]) => a.remote!.at - b.remote!.at);
      const count = () => Object.values(next).filter(item => item.local || item.remote).length;
      let raw = JSON.stringify({ version: 1, entries: next });
      while ((count() > MAX_CACHE_ENTRIES || utf8Bytes(raw) > MAX_STORAGE_BYTES) && evictable.length) {
        const [key, item] = evictable.shift()!;
        const { remote: _remote, ...kept } = item; next[key] = kept;
        raw = JSON.stringify({ version: 1, entries: next });
      }
      if (count() > MAX_CACHE_ENTRIES || utf8Bytes(raw) > MAX_STORAGE_BYTES || Object.keys(next).length > 10_000) throw new Error('歌词存储已满，请移除部分本地歌词后重试。');
      await this.storage.setItem(LYRICS_STORAGE_KEY, raw);
      this.entries = next;
    });
    this.writes = operation.catch(() => undefined);
    return operation;
  }
  setOffset(id: string, offset: number) { return this.change(id, previous => ({ ...previous, offset: normalizeLyricOffset(offset) })); }
  saveLocal(id: string, raw: string, name: string) { parseLrc(raw); return this.change(id, previous => ({ ...previous, local: { text: raw, name: name.replace(/[\u0000-\u001f]/g, '').slice(0, 120) } })); }
  saveRemote(id: string, raw: string, source: string, at = Date.now()) { parseLrc(raw); return this.change(id, previous => ({ ...previous, remote: { text: raw, source: source.slice(0, 80), at } })); }
  clearLocal(id: string) { return this.change(id, previous => { const { local: _local, ...kept } = previous; return kept; }); }
  clearRemote(id: string) { return this.change(id, previous => { const { remote: _remote, ...kept } = previous; return kept; }); }
}
