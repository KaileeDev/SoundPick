import { chooseRecord, editPlaylist, migratePlaylist, playlistIds, validPlaylistState } from './playlist-sync';
export type Track = {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  cover: string;
  source: 'demo' | 'local' | 'url' | 'custom';
  url?: string;
  platform?: 'kw' | 'kg' | 'tx' | 'wy' | 'mg';
  platformSelection?: 'manual';
  musicInfo?: Record<string, unknown>;
};
export type Playlist = { id: string; name: string; description: string; cover: string; trackIds: string[] };
export type SyncRecord = { id: string; kind: 'track' | 'playlist' | 'favorite' | 'playback'; updatedAt: number; deleted: boolean; data: Record<string, unknown> };
export type PlaybackCheckpoint = { deviceId: string; trackId: string; position: number; queueIds?: string[]; mode?: 'order' | 'repeat' | 'shuffle'; updatedAt: number };
export type Library = { version: 1 | 2; records: SyncRecord[]; history: string[] };
export const MAX_RECORDS = 10_000;
export const MAX_LIBRARY_BYTES = 16 * 1024 * 1024;
const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const RECORD_FIELDS = 'data,deleted,id,kind,updatedAt';
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// Hermes and browsers need no Node Buffer or TextEncoder for these size checks.
export function utf8Bytes(text: string): number {
  let count = 0;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    count += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return count;
}

export function isId(value: unknown): value is string {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isBoundedJSON(value: unknown, depth = 0): boolean {
  if (depth > 10) return false;
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return value.length <= 16_384;
  if (Array.isArray(value)) return value.length <= MAX_RECORDS && value.every(item => isBoundedJSON(item, depth + 1));
  if (isObject(value)) {
    const keys = Object.keys(value);
    return keys.length <= 128 && keys.every(key => key.length <= 128 && !BAD_KEYS.has(key) && isBoundedJSON(value[key], depth + 1));
  }
  return false;
}

export function stableJSON(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJSON).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stableJSON((value as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

export function mergeRecords(...sets: SyncRecord[][]): SyncRecord[] {
  const map = new Map<string, SyncRecord>();
  for (const records of sets) for (const record of records) {
    const old = map.get(record.id);
    if (old && old.kind !== record.kind) throw new Error('同一个同步记录不能改变类型。');
    map.set(record.id, chooseRecord(old, record));
  }
  if (map.size > MAX_RECORDS) throw new Error('音乐库最多支持 10,000 条记录（含删除记录）。');
  for (const record of map.values()) if (utf8Bytes(JSON.stringify(record)) > (record.kind === 'playlist' ? 1024 : 32) * 1024) throw new Error('单条音乐信息超出容量，原数据未改变。');
  const merged = [...map.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  if (utf8Bytes(JSON.stringify({ protocol: 1, records: merged })) > MAX_LIBRARY_BYTES) throw new Error('音乐库超过 16 MiB，请减少歌曲信息后重试。');
  return merged;
}

export function isRecord(value: unknown, now = Date.now()): value is SyncRecord {
  if (!isObject(value) || Object.keys(value).sort().join(',') !== RECORD_FIELDS) return false;
  const r = value as SyncRecord;
  if (!isId(r.id) || !Number.isSafeInteger(r.updatedAt) || r.updatedAt < 0 || r.updatedAt > now + 5 * 60_000 || typeof r.deleted !== 'boolean' || !isObject(r.data)) return false;
  if (!['track', 'playlist', 'favorite', 'playback'].includes(r.kind) || !r.id.startsWith(`${r.kind}:`)) return false;
  if (!isId(r.id.slice(r.kind.length + 1)) || !isBoundedJSON(r.data) || utf8Bytes(JSON.stringify(r)) > (r.kind === 'playlist' ? 1024 : 32) * 1024) return false;
  if (r.deleted) return true;
  const d = r.data;
  if (r.kind === 'playback') return isId(d.deviceId) && r.id === `playback:${d.deviceId}` && isId(d.trackId) && typeof d.position === 'number' && Number.isFinite(d.position) && d.position >= 0 && d.position <= 86400 && (d.queueIds === undefined || (Array.isArray(d.queueIds) && d.queueIds.length <= 1000 && d.queueIds.every(isId))) && (d.mode === undefined || ['order', 'repeat', 'shuffle'].includes(String(d.mode)));
  if (r.kind === 'favorite') return isId(d.trackId) && r.id === `favorite:${d.trackId}`;
  if (!isId(d.id) || r.id !== `${r.kind}:${d.id}`) return false;
  if (r.kind === 'playlist') return typeof d.name === 'string' && !!d.name.trim() && typeof d.description === 'string' && typeof d.cover === 'string' && Array.isArray(d.trackIds) && d.trackIds.every(isId) && (d.sync === undefined || (validPlaylistState(d.sync, r.updatedAt) && d.name === d.sync.fields.name.value && d.description === d.sync.fields.description.value && d.cover === d.sync.fields.cover.value && stableJSON(d.trackIds) === stableJSON(playlistIds(d.sync))));
  return typeof d.title === 'string' && !!d.title.trim() && typeof d.artist === 'string' && typeof d.album === 'string' && typeof d.cover === 'string' && typeof d.duration === 'number' && Number.isFinite(d.duration) && d.duration >= 0 && ['demo', 'local', 'url', 'custom'].includes(String(d.source)) && (d.url === undefined || (typeof d.url === 'string' && isAudioURL(d.url))) && (d.source !== 'url' || typeof d.url === 'string') && (d.source !== 'custom' || (['kw', 'kg', 'tx', 'wy', 'mg'].includes(String(d.platform)) && isObject(d.musicInfo) && d.url === undefined));
}

export function isAudioURL(value: string) {
  try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password; } catch { return false; }
}

export function selectLibrary(records: SyncRecord[]) {
  const active = records.filter(r => !r.deleted);
  return {
    tracks: active.filter(r => r.kind === 'track').map(r => r.data as unknown as Track),
    playlists: active.filter(r => r.kind === 'playlist').map(r => r.data as unknown as Playlist),
    playback: active.filter(r => r.kind === 'playback').map(r => ({ ...r.data, updatedAt: r.updatedAt } as PlaybackCheckpoint)),
    favorites: new Set(active.filter(r => r.kind === 'favorite').map(r => r.data.trackId as string)),
  };
}

export function parseBackup(text: string): SyncRecord[] {
  try {
    // Allow JSON formatting/history overhead; the merged records retain the server's 16 MiB cap.
    if (utf8Bytes(text) > MAX_LIBRARY_BYTES + 2 * 1024 * 1024) throw new Error();
    const parsed: unknown = JSON.parse(text);
    if (!isObject(parsed) || ![1, 2, '1', '2'].some(version => version === parsed.version) || !Array.isArray(parsed.records) || parsed.records.length > MAX_RECORDS || !parsed.records.every(record => isRecord(record))) throw new Error();
    if (Object.keys(parsed).some(key => !['version', 'records', 'history'].includes(key))) throw new Error();
    if (parsed.history !== undefined && (!Array.isArray(parsed.history) || parsed.history.length > 100 || !parsed.history.every(isId))) throw new Error();
    return mergeRecords(parsed.records);
  } catch {
    throw new Error('这个文件不是有效的拾音备份，或包含超限数据、无效时间。原音乐库未改变。');
  }
}

/** Every local edit advances beyond the current record, even within one millisecond. */
export function writeRecord(library: Library, kind: SyncRecord['kind'], id: string, data: Record<string, unknown>, deleted = false, now = Date.now(), actor = 'local'): Library {
  return writeRecords(library, [{ kind, id, data, deleted }], now, actor);
}

export type RecordWrite = { kind: SyncRecord['kind']; id: string; data: Record<string, unknown>; deleted?: boolean };
/** One validation/merge for a batch; failure never commits a partial music library. */
export function writeRecords(library: Library, writes: RecordWrite[], now = Date.now(), actor = 'local'): Library {
  const current = new Map(library.records.map(record => [record.id, record]));
  const pending: SyncRecord[] = [];
  for (const { kind, id, data: input, deleted = false } of writes) {
    const recordId = `${kind}:${id}`, previous = current.get(recordId);
    const updatedAt = Math.max(now, (previous?.updatedAt ?? -1) + 1);
    const data = kind === 'playlist' && !deleted ? editPlaylist(previous, input, updatedAt, actor) : input;
    const record: SyncRecord = { id: recordId, kind, data, deleted, updatedAt };
    if (!isRecord(record, now)) throw new Error('音乐信息无效或过长，请检查后重试。');
    pending.push(record); current.set(recordId, record);
  }
  return { ...library, records: mergeRecords(library.records, pending) };
}

export function toggleFavoriteInLibrary(library: Library, trackId: string, now = Date.now()): Library {
  const current = library.records.find(record => record.id === `favorite:${trackId}`);
  return writeRecord(library, 'favorite', trackId, { trackId }, !!current && !current.deleted, now);
}

export function addTrackToPlaylist(library: Library, playlistId: string, trackId: string, now = Date.now(), actor = 'local'): Library {
  const record = library.records.find(item => item.id === `playlist:${playlistId}` && !item.deleted);
  if (!record) return library;
  const playlist = record.data as unknown as Playlist;
  if (playlist.trackIds.includes(trackId)) return library;
  return writeRecord(library, 'playlist', playlistId, { ...playlist, trackIds: [...playlist.trackIds, trackId] }, false, now, actor);
}

export function migrateLibrary(library: Library): Library {
  return { ...library, version: 2, records: library.records.map(migratePlaylist) };
}

export function formatTime(seconds: number) {
  const n = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
}

export function nextIndex(current: number, length: number, mode: 'order' | 'repeat' | 'shuffle', random = Math.random) {
  if (length === 0) return -1;
  if (mode === 'repeat') return Math.max(0, current);
  if (mode === 'shuffle' && length > 1) return (Math.max(0, current) + 1 + Math.floor(random() * (length - 1))) % length;
  return (current + 1) % length;
}
