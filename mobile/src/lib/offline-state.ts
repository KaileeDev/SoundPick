import { isId } from './model';

export const MAX_AUDIO_BYTES = 50 * 1024 * 1024;
export type AudioEntry = { id: string; kind: 'import' | 'download'; name: string; bytes: number; addedAt: number; mime: string; uri?: string; format?: string; quality?: string; sourceName?: string };
export type AudioInventoryEntry = AudioEntry & { exists: boolean; orphan: boolean };
export function decodeAudioEntries(raw: string | null): Record<string, AudioEntry> {
  if (!raw) return {};
  let value; try { value = JSON.parse(raw); } catch { throw new Error('本机文件索引无法读取，原文件已保留。'); }
  if (value?.version !== 1 || !Array.isArray(value.entries) || value.entries.length > 10000) throw new Error('本机文件索引无法读取，原文件已保留。');
  const entries: Record<string, AudioEntry> = {};
  for (const e of value.entries) {
    if (!e || !isId(e.id) || !['import', 'download'].includes(e.kind) || typeof e.name !== 'string' || e.name.length > 512 || !Number.isSafeInteger(e.bytes) || e.bytes < 0 || !Number.isFinite(e.addedAt)) throw new Error('本机文件索引包含无效记录，原文件已保留。');
    entries[e.id] = { id: e.id, kind: e.kind, name: e.name, bytes: e.bytes, addedAt: e.addedAt, mime: typeof e.mime === 'string' ? e.mime.slice(0, 128) : 'audio/*', ...Object.fromEntries(['uri', 'format', 'quality', 'sourceName'].flatMap(k => typeof e[k] === 'string' && e[k].length < 4096 ? [[k, e[k]]] : [])) };
  }
  return entries;
}
export function ownedAudioUri(uri: string, roots: string[]): boolean {
  try {
    const u = new URL(uri), decoded = decodeURIComponent(u.pathname);
    if (u.protocol !== 'file:' || u.host || u.search || u.hash || decoded.includes('\\') || decoded.split('/').includes('..')) return false;
    return roots.some(root => { const base = decodeURIComponent(new URL(root).pathname).replace(/\/$/, '') + '/'; return decoded.startsWith(base); });
  } catch { return false; }
}
export function audioSignature(bytes: Uint8Array): string | null {
  const text = (start: number, length: number) => String.fromCharCode(...bytes.subarray(start, start + length));
  if (bytes.length < 12) return null;
  if (['RIFF', 'RIFX', 'RF64'].includes(text(0, 4)) && text(8, 4) === 'WAVE') return 'WAV';
  if (text(0, 4) === 'fLaC') return 'FLAC';
  if (text(0, 4) === 'OggS') return 'Ogg';
  if (text(4, 4) === 'ftyp') return 'M4A';
  if (bytes[0] === 255 && (bytes[1] & 246) === 240) return 'AAC';
  if (text(0, 3) === 'ID3' || bytes[0] === 255 && (bytes[1] & 224) === 224) return 'MP3/AAC';
  if (text(0, 4) === 'FORM' && ['AIFF', 'AIFC'].includes(text(8, 4))) return 'AIFF';
  if (text(0, 4) === 'caff') return 'CAF';
  if (text(0, 5) === '#!AMR') return 'AMR';
  return null;
}
export function audioBytesLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GiB`;
}
