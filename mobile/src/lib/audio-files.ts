import { Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { sha256 } from '@noble/hashes/sha2.js';
import { Track, isId } from './model';
import { AudioEntry, AudioInventoryEntry, MAX_AUDIO_BYTES, audioSignature, decodeAudioEntries, ownedAudioUri } from './offline-state';
import { readAudioMetadata } from './audio-metadata';

const ENTRIES_KEY = 'yinxinle.audio-files.v1', LEGACY_KEY = 'yinxinle.files.v1';
let chain = Promise.resolve(), revision = 0;
const listeners = new Set<() => void>();
export const audioRevision = () => revision;
export const subscribeAudioFiles = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
function changed() { revision++; listeners.forEach(fn => fn()); }
function serial<T>(fn: () => Promise<T>): Promise<T> { const work = chain.then(fn, fn); chain = work.then(() => undefined, () => undefined); return work; }
function abortIfNeeded(signal?: AbortSignal) { if (signal?.aborted) { const e = new Error('操作已取消'); e.name = 'AbortError'; throw e; } }
function hash(bytes: Uint8Array) { return Array.from(sha256(bytes), b => b.toString(16).padStart(2, '0')).join(''); }
function roots() { return [new Directory(Paths.document, 'music').uri, new Directory(Paths.document, 'offline').uri]; }
async function entries() { return decodeAudioEntries(await AsyncStorage.getItem(ENTRIES_KEY)); }
async function legacy(): Promise<Record<string, string>> {
  const raw = await AsyncStorage.getItem(LEGACY_KEY); if (!raw) return {};
  let value; try { value = JSON.parse(raw); } catch { throw new Error('旧版本机文件索引无法读取，原文件已保留。'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('旧版本机文件索引无法读取，原文件已保留。');
  return Object.fromEntries(Object.entries(value).filter(([id, uri]) => isId(id) && typeof uri === 'string')) as Record<string, string>;
}
async function persist(value: Record<string, AudioEntry>) { await AsyncStorage.setItem(ENTRIES_KEY, JSON.stringify({ version: 1, entries: Object.values(value) })); }
async function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('yinxinle-audio', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('浏览器无法读取本机音频，请检查存储权限。'));
  });
}
async function blobFor(id: string): Promise<Blob | undefined> {
  const db = await database();
  try { return await new Promise((resolve, reject) => { const r = db.transaction('files').objectStore('files').get(id); r.onsuccess = () => resolve(r.result instanceof Blob ? r.result : undefined); r.onerror = () => reject(r.error); }); }
  finally { db.close(); }
}
async function changeBlob(id: string, blob?: Blob) {
  const db = await database();
  try { await new Promise<void>((resolve, reject) => { const tx = db.transaction('files', 'readwrite'), store = tx.objectStore('files'); if (blob) store.put(blob, id); else store.delete(id); tx.oncomplete = () => resolve(); tx.onerror = () => reject(new Error('音频保存失败，请检查浏览器存储空间。')); tx.onabort = () => reject(new Error('本机音频操作被中断。')); }); }
  finally { db.close(); }
}
async function commitBlob(id: string, temporary: string, blob: Blob) {
  const db = await database();
  try { await new Promise<void>((resolve, reject) => { const tx = db.transaction('files', 'readwrite'), files = tx.objectStore('files'); files.put(blob, id); files.delete(temporary); tx.oncomplete = () => resolve(); tx.onerror = () => reject(new Error('音频副本提交失败，原副本已保留。')); tx.onabort = () => reject(new Error('音频副本提交被中断。')); }); }
  finally { db.close(); }
}
async function stored(id: string, records: Record<string, AudioEntry>) {
  const entry = records[id];
  if (Platform.OS === 'web') { const blob = await blobFor(id); return blob?.size && (!entry?.bytes || entry.bytes === blob.size) ? { blob, bytes: blob.size, entry } : null; }
  const uri = entry?.uri || (await legacy())[id];
  if (!uri || !ownedAudioUri(uri, roots())) return null;
  const file = new File(uri);
  return file.exists && file.size > 0 && (!entry?.bytes || entry.bytes === file.size) ? { uri, bytes: file.size, entry } : null;
}
export async function storedAudio(id: string): Promise<{ uri: string; entry?: AudioEntry } | null> {
  // A song without a local copy must not wait behind unrelated writes or a full
  // inventory scan. Positive hits still recheck inside the mutation queue.
  const records = await entries();
  if (!records[id] && (Platform.OS === 'web' ? !(await blobFor(id))?.size : !(await legacy())[id])) return null;
  return serial(async () => { const value = await stored(id, await entries()); return value ? { uri: value.blob ? URL.createObjectURL(value.blob) : value.uri!, entry: value.entry } : null; });
}

/** Hold the copy in place while a caller reads it. The destination picker must run first. */
export function readAudioCopy<T>(entry: AudioInventoryEntry, read: (uri: string) => Promise<T>): Promise<T> {
  return serial(async () => {
    const value = await stored(entry.id, await entries());
    if (value?.uri && value.uri === entry.uri && value.bytes === entry.bytes) return read(value.uri);
    if (entry.orphan && entry.uri && ownedAudioUri(entry.uri, roots()) && !entry.uri.endsWith('.part')) {
      const file = new File(entry.uri);
      if (file.exists && file.size > 0 && file.size === entry.bytes) return read(file.uri);
    }
    throw new Error('找不到完整的音频副本，请重新检查本机文件。');
  });
}
async function store(entry: AudioEntry, bytes: Uint8Array, signal?: AbortSignal): Promise<{ created: boolean; entry: AudioEntry }> {
  return serial(async () => {
    abortIfNeeded(signal); const records = await entries(), existing = await stored(entry.id, records);
    if (existing) return { created: false, entry: existing.entry || entry };
    const original = records[entry.id], originalBlob = Platform.OS === 'web' ? await blobFor(entry.id) : undefined;
    const temporary = `pending-${entry.id.slice(0, 80)}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.part`;
    let uri: string | undefined, pendingFile: File | undefined, targetFile: File | undefined, blob: Blob | undefined, indexAttempted = false, blobCommitted = false;
    const attemptedUris: string[] = [];
    try {
      if (Platform.OS === 'web') { blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: entry.mime }); await changeBlob(temporary, blob); }
      else {
        if (Paths.availableDiskSpace < bytes.length + 1024 * 1024) throw new Error('设备剩余空间不足，未保存音频。');
        const directory = new Directory(Paths.document, entry.kind === 'import' ? 'music' : 'offline'); directory.create({ intermediates: true, idempotent: true });
        const ext = entry.format === 'WAV' ? 'wav' : entry.format === 'FLAC' ? 'flac' : ['M4A', 'MP4'].includes(entry.format || '') ? 'm4a' : ['Ogg', 'Opus', 'Vorbis'].some(f => entry.format?.startsWith(f)) ? 'ogg' : entry.format === 'AAC' ? 'aac' : entry.name.match(/\.([a-zA-Z0-9]{1,8})$/)?.[1] || 'mp3';
        const name = `${encodeURIComponent(entry.id)}--${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        pendingFile = new File(directory, `${name}.part`); targetFile = new File(directory, `${name}.${ext}`); uri = targetFile.uri;
        attemptedUris.push(pendingFile.uri, targetFile.uri);
        await pendingFile.write(bytes);
        if (pendingFile.size !== bytes.length) throw new Error('音频写入不完整，未保存副本。');
      }
      abortIfNeeded(signal); const saved = { ...entry, ...(uri ? { uri } : {}) }; records[entry.id] = saved; indexAttempted = true; await persist(records);
      abortIfNeeded(signal);
      if (Platform.OS === 'web') { await commitBlob(entry.id, temporary, blob!); blobCommitted = true; }
      else await pendingFile!.move(targetFile!);
      abortIfNeeded(signal);
      changed(); return { created: !original && !originalBlob, entry: saved };
    } catch (error) {
      if (indexAttempted) { if (original) records[entry.id] = original; else delete records[entry.id]; await persist(records).catch(() => {}); }
      if (Platform.OS === 'web') { if (blobCommitted) await changeBlob(entry.id, originalBlob).catch(() => {}); await changeBlob(temporary).catch(() => {}); }
      else for (const attempted of attemptedUris) if (ownedAudioUri(attempted, roots())) { try { const f = new File(attempted); if (f.exists) f.delete(); } catch {} }
      changed();
      throw error;
    }
  });
}
export async function audioInventory(tracks: Track[]): Promise<AudioInventoryEntry[]> {
  return serial(async () => {
    const records = await entries(), known = new Map(tracks.map(t => [t.id, t])), result = new Map<string, AudioInventoryEntry>();
    const add = (id: string, bytes: number, uri?: string, mime?: string) => {
      const e = records[id] || { id, kind: id.startsWith('local-') ? 'import' : 'download', name: known.get(id)?.title || '未关联的音频副本', bytes, mime: mime || 'audio/*', addedAt: 0, ...(uri ? { uri } : {}) };
      result.set(id, { ...e, ...(uri ? { uri } : {}), bytes, exists: bytes > 0 && !id.endsWith('.part') && !uri?.endsWith('.part') && (!records[id]?.bytes || records[id].bytes === bytes), orphan: !known.has(id) });
    };
    if (Platform.OS === 'web') {
      const db = await database();
      try { await new Promise<void>((resolve, reject) => { const cursor = db.transaction('files').objectStore('files').openCursor(); cursor.onsuccess = () => { const c = cursor.result; if (!c) { resolve(); return; } if (typeof c.key === 'string' && isId(c.key) && c.value instanceof Blob) add(c.key, c.value.size, undefined, c.value.type); c.continue(); }; cursor.onerror = () => reject(cursor.error); }); }
      finally { db.close(); }
    } else {
      const files = { ...await legacy(), ...Object.fromEntries(Object.values(records).flatMap(e => e.uri ? [[e.id, e.uri]] : [])) }, seen = new Set<string>();
      for (const [id, uri] of Object.entries(files)) { if (!ownedAudioUri(uri, roots())) continue; const file = new File(uri); seen.add(uri); if (file.exists) add(id, file.size, uri); }
      for (const uri of roots()) {
        const directory = new Directory(uri); if (!directory.exists) continue;
        for (const file of directory.list()) if (file instanceof File && !seen.has(file.uri)) { const id = `orphan-${hash(new TextEncoder().encode(file.uri)).slice(0, 24)}`; add(id, file.size, file.uri); result.get(id)!.kind = uri.includes('/music') ? 'import' : 'download'; result.get(id)!.name = file.name; }
      }
    }
    for (const e of Object.values(records)) if (!result.has(e.id)) result.set(e.id, { ...e, bytes: 0, exists: false, orphan: !known.has(e.id) });
    for (const t of tracks) if (t.source === 'local' && !result.has(t.id)) result.set(t.id, { id: t.id, kind: 'import', name: t.title, bytes: 0, addedAt: 0, mime: 'audio/*', exists: false, orphan: false });
    return [...result.values()].sort((a, b) => b.addedAt - a.addedAt || a.name.localeCompare(b.name));
  });
}
/** Deletes only identified app-owned copies. Metadata and the originally picked files are retained. */
export async function removeAudioCopies(selected: AudioInventoryEntry[]): Promise<{ removed: number; failed: number; removedIds: string[] }> {
  return serial(async () => {
    const records = await entries(), old = Platform.OS === 'web' ? {} : await legacy(), originalRecords = { ...records }, originalLegacy = { ...old };
    const candidates: { entry: AudioInventoryEntry; uri?: string }[] = [], removedIds: string[] = []; let failed = 0;
    for (const e of selected) {
      try {
        const current = records[e.id];
        if (current && current.addedAt > e.addedAt) throw new Error('副本已更新，请重新检查');
        const uri = current?.uri || e.uri || old[e.id];
        if (Platform.OS !== 'web' && uri && (!ownedAudioUri(uri, roots()) || Object.values(records).some(other => other.id !== e.id && other.uri === uri))) throw new Error('非目标应用副本');
        candidates.push({ entry: e, uri }); delete records[e.id]; delete old[e.id];
      } catch { failed++; }
    }
    try {
      // Commit the index before irreversible deletion. If the index cannot be saved, retain every audio file.
      try { await persist(records); if (Platform.OS !== 'web') await AsyncStorage.setItem(LEGACY_KEY, JSON.stringify(old)); }
      catch (error) { await persist(originalRecords).catch(() => {}); if (Platform.OS !== 'web') await AsyncStorage.setItem(LEGACY_KEY, JSON.stringify(originalLegacy)).catch(() => {}); throw error; }
      for (const { entry, uri } of candidates) {
        try { if (Platform.OS === 'web') await changeBlob(entry.id); else if (uri) { const f = new File(uri); if (f.exists) f.delete(); } removedIds.push(entry.id); }
        catch { failed++; if (originalRecords[entry.id]) records[entry.id] = originalRecords[entry.id]; if (originalLegacy[entry.id]) old[entry.id] = originalLegacy[entry.id]; }
      }
      if (failed) { await persist(records); if (Platform.OS !== 'web') await AsyncStorage.setItem(LEGACY_KEY, JSON.stringify(old)); }
      return { removed: removedIds.length, failed, removedIds };
    } finally { changed(); }
  });
}
export async function deleteLocalAudio(ids: string[]) {
  const items = await audioInventory([]), wanted = new Set(ids);
  return removeAudioCopies(items.filter(e => wanted.has(e.id)));
}
export async function deviceStorage(): Promise<{ available?: number; quota?: number; usage?: number }> {
  if (Platform.OS === 'web') { const estimate = await navigator.storage?.estimate?.(); return estimate ? { available: estimate.quota === undefined ? undefined : Math.max(0, estimate.quota - (estimate.usage || 0)), quota: estimate.quota, usage: estimate.usage } : {}; }
  return { available: Paths.availableDiskSpace };
}
async function embeddedCover(data: Uint8Array, mime: string): Promise<string | undefined> {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'; let encoded = '';
  for (let i = 0; i < data.length; i += 3) { const n = data[i] << 16 | (data[i + 1] || 0) << 8 | data[i + 2] || 0; encoded += alphabet[n >>> 18] + alphabet[n >>> 12 & 63] + (i + 1 < data.length ? alphabet[n >>> 6 & 63] : '=') + (i + 2 < data.length ? alphabet[n & 63] : '='); }
  const context = ImageManipulator.manipulate(`data:${mime};base64,${encoded}`);
  try {
    const original = await context.renderAsync();
    try {
      if (!original.width || !original.height || original.width * original.height > 40_000_000) return;
      const side = Math.min(original.width, original.height);
      for (const [size, compress] of [[192, .65], [144, .5], [96, .4]]) {
        context.reset().crop({ originX: Math.floor((original.width - side) / 2), originY: Math.floor((original.height - side) / 2), width: side, height: side }).resize({ width: size, height: size });
        const rendered = await context.renderAsync();
        try { const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress, base64: true }); try { if (saved.base64 && saved.base64.length <= 12000) return `data:image/jpeg;base64,${saved.base64}`; } finally { if (Platform.OS !== 'web' && ownedAudioUri(saved.uri, [Paths.cache.uri])) { const f = new File(saved.uri); if (f.exists) f.delete(); } } }
        finally { rendered.release(); }
      }
    } finally { original.release(); }
  } finally { context.release(); }
}
/** Refresh tags from an existing app copy, without opening or changing the user's original file. */
export async function localTrackMetadata(track: Track): Promise<{ update: Partial<Track>; message: string }> {
  if (track.source !== 'local') throw new Error('只能从导入的本机音乐读取标签。');
  const bytes = await serial(async () => { const value = await stored(track.id, await entries()); if (!value) throw new Error('音频副本缺失，请重新导入。'); if (value.bytes > MAX_AUDIO_BYTES) throw new Error('文件超过 50 MiB，未读取标签。'); return value.blob ? new Uint8Array(await value.blob.arrayBuffer()) : new File(value.uri!).bytes(); });
  const meta = readAudioMetadata(bytes), update: Partial<Track> = {};
  if (meta.title) update.title = meta.title; if (meta.artist) update.artist = meta.artist; if (meta.album) update.album = meta.album; if (meta.duration) update.duration = meta.duration;
  if (meta.artwork) { try { const cover = await embeddedCover(meta.artwork.data, meta.artwork.mimeType); if (cover) update.cover = cover; } catch { /* Keep the existing cover when embedded artwork cannot be decoded. */ } }
  return { update, message: Object.entries(update).some(([key, value]) => track[key as keyof Track] !== value) ? '歌曲标签已更新' : '歌曲信息已核对，现有信息保留' };
}
export type AudioImportItem = { name: string; status: 'imported' | 'duplicate' | 'restored' | 'failed'; message: string; trackId?: string };
export type AudioImportProgress = { total: number; completed: number; current: string; items: AudioImportItem[]; canceled: boolean };
export async function importAudioBatch(options: { signal: AbortSignal; knownTrack: (id: string) => Track | undefined; onTrack: (track: Track) => void; onProgress: (progress: AudioImportProgress) => void }): Promise<AudioImportProgress> {
  const picked = await DocumentPicker.getDocumentAsync({ type: ['audio/*', 'application/ogg', 'application/octet-stream'], multiple: true, copyToCacheDirectory: true });
  const progress: AudioImportProgress = { total: picked.canceled ? 0 : picked.assets.length, completed: 0, current: '', items: [], canceled: picked.canceled };
  if (picked.canceled) return progress;
  try {
  if (picked.assets.length > 500) throw new Error('一次最多导入 500 个文件，请分批选择。');
  for (const asset of picked.assets) {
    if (options.signal.aborted) { progress.canceled = true; break; }
    progress.current = asset.name; options.onProgress({ ...progress, items: [...progress.items] });
    let createdId = '';
    try {
      if ((asset.size || 0) > MAX_AUDIO_BYTES) throw new Error('文件超过 50 MiB，已跳过。');
      const blob = Platform.OS === 'web' ? asset.file || await (await fetch(asset.uri)).blob() : null;
      if (blob && blob.size > MAX_AUDIO_BYTES || !blob && new File(asset.uri).size > MAX_AUDIO_BYTES) throw new Error('文件超过 50 MiB，已跳过。');
      const bytes = blob ? new Uint8Array(await blob.arrayBuffer()) : await new File(asset.uri).bytes(); abortIfNeeded(options.signal);
      if (!bytes.length) throw new Error('文件为空，已跳过。');
      const format = audioSignature(bytes); if (!format) throw new Error('无法识别为音频文件，已跳过。');
      const id = `local-${hash(bytes)}`, known = options.knownTrack(id), previous = await stored(id, await entries());
      if (known && previous) { progress.items.push({ name: asset.name, status: 'duplicate', trackId: id, message: '已在音乐库和此设备，跳过重复文件。' }); }
      else {
        const meta = readAudioMetadata(bytes), warnings = [...meta.warnings]; let cover: string | undefined;
        if (meta.artwork) { try { cover = await embeddedCover(meta.artwork.data, meta.artwork.mimeType); if (!cover) warnings.push('封面未能压缩，使用默认封面'); } catch { warnings.push('内嵌封面读取失败，音乐仍可使用'); } }
        abortIfNeeded(options.signal);
        const entry: AudioEntry = { id, kind: 'import', name: asset.name.slice(0, 512), bytes: bytes.length, mime: blob?.type || asset.mimeType || 'audio/*', format: meta.format || format, addedAt: Date.now() };
        const saved = await store(entry, bytes, options.signal); if (saved.created) createdId = id;
        const track: Track = known || { id, title: meta.title || asset.name.replace(/\.[^.]+$/, '').slice(0, 512) || '未命名音乐', artist: meta.artist || '本地音乐', album: meta.album || '导入的音乐', duration: meta.duration || 0, cover: cover || 'meadow', source: 'local' };
        if (!known) options.onTrack(track);
        progress.items.push({ name: asset.name, trackId: id, status: known ? 'restored' : 'imported', message: known ? '已恢复此设备的音频副本。' : warnings.length ? warnings.join('；').slice(0, 500) : meta.title ? '歌曲标签已读取。' : '未找到标题标签，使用文件名。' });
      }
    } catch (error) {
      if (createdId) await deleteLocalAudio([createdId]).catch(() => {});
      if (options.signal.aborted) { progress.canceled = true; break; }
      progress.items.push({ name: asset.name, status: 'failed', message: error instanceof Error ? error.message : '导入失败，可重新选择文件重试。' });
    } finally {
      if (Platform.OS !== 'web' && ownedAudioUri(asset.uri, [Paths.cache.uri])) { try { const copy = new File(asset.uri); if (copy.exists) copy.delete(); } catch {} }
    }
    progress.completed = progress.items.length; options.onProgress({ ...progress, items: [...progress.items] });
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  progress.current = ''; options.onProgress({ ...progress, items: [...progress.items] }); return progress;
  } finally {
    if (Platform.OS !== 'web') for (const asset of picked.assets) if (ownedAudioUri(asset.uri, [Paths.cache.uri])) { try { const copy = new File(asset.uri); if (copy.exists) copy.delete(); } catch {} }
  }
}
export async function saveDownloadedAudio(track: Track, bytes: Uint8Array, mime: string, resolved: { quality?: string; sourceName?: string }, signal: AbortSignal): Promise<void> {
  abortIfNeeded(signal); const format = audioSignature(bytes); if (!format || bytes.length > MAX_AUDIO_BYTES) throw new Error('下载文件无效，未保留副本。');
  const meta = readAudioMetadata(bytes);
  await store({ id: track.id, kind: 'download', name: track.title.slice(0, 512), bytes: bytes.length, mime, format: meta.format || format, quality: resolved.quality, sourceName: resolved.sourceName, addedAt: Date.now() }, bytes, signal);
}
