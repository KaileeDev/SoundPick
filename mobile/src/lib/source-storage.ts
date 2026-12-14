import { ARCHIVE_LIMIT } from './source-archive';
import { Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { decodeStoredSources, parseSource, qualities, SOURCE_LIMIT, SourceScript } from './sources';

export type SourceStore = { scripts: SourceScript[]; activeId: string | null; quality: string; previous?: Record<string, SourceScript> };
const empty: SourceStore = { scripts: [], activeId: null, quality: '320k' };
async function webStorage(write?: string): Promise<string | null> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('yinxinle-sources', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('settings');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('无法打开音源存储，请检查浏览器存储权限。'));
  });
  try {
    return await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction('settings', write === undefined ? 'readonly' : 'readwrite');
      const store = tx.objectStore('settings');
      const request = write === undefined ? store.get('sources') : store.put(write, 'sources');
      tx.oncomplete = () => resolve(write === undefined ? request.result ?? null : write);
      tx.onerror = tx.onabort = () => reject(new Error('音源保存失败，请检查设备剩余空间。'));
    });
  } finally { db.close(); }
}
export async function readSources(): Promise<SourceStore> {
  let text: string | null;
  if (Platform.OS === 'web') text = await webStorage();
  else { const file = new File(Paths.document, 'lx-sources.json'); text = file.exists ? await file.text() : null; }
  if (!text) return empty;
  const decoded = decodeStoredSources(text), saved = JSON.parse(text);
  const previous: Record<string, SourceScript> = {};
  for (const script of decoded.scripts) {
    const old = saved.previous?.[script.id];
    if (!old) continue;
    try { previous[script.id] = decodeStoredSources(JSON.stringify({ version: 1, scripts: [old] })).scripts[0]; } catch { /* A broken rollback copy must not prevent loading the active source. */ }
  }
  return { ...decoded, previous, quality: qualities.includes(saved.quality) ? saved.quality : '320k' };
}
export async function writeSources(store: SourceStore): Promise<void> {
  const text = JSON.stringify({ version: 1, ...store });
  if (Platform.OS === 'web') await webStorage(text);
  else new File(Paths.document, 'lx-sources.json').write(text);
}
export async function pickSource(): Promise<SourceScript | null> {
  // Android providers often identify .js as text/plain or application/octet-stream.
  // Keep the picker broad, then validate the actual extension, header and size.
  const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
  if (result.canceled) return null;
  const asset = result.assets[0];
  if ((asset.size ?? 0) > SOURCE_LIMIT) throw new Error('音源文件不能超过 2 MB。');
  const code = Platform.OS === 'web' ? asset.file ? await asset.file.text() : await (await fetch(asset.uri)).text() : await new File(asset.uri).text();
  return parseSource(code, asset.name);
}

export async function pickSourceArchive() {
  const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
  if (result.canceled) return null;
  const asset = result.assets[0];
  if (!/\.zip$/i.test(asset.name) || (asset.size ?? 0) > ARCHIVE_LIMIT) throw new Error('请选择不超过 12 MB 的 ZIP 音源包。');
  return Platform.OS === 'web'
    ? new Uint8Array(await (asset.file ?? await (await fetch(asset.uri)).blob()).arrayBuffer())
    : new File(asset.uri).bytes();
}
