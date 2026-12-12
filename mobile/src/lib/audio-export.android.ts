import { Directory, File, FileMode } from 'expo-file-system';
import { readAudioCopy } from './audio-files';
import type { AudioInventoryEntry } from './offline-state';

export async function exportAudioCopy(entry: AudioInventoryEntry, title: string): Promise<string | null> {
  let directory: Directory;
  try {
    directory = await Directory.pickDirectoryAsync();
  } catch (error) {
    if (error && typeof error === 'object' && (
      ('code' in error && error.code === 'ERR_PICKER_CANCELLED') ||
      ('message' in error && typeof error.message === 'string' && error.message.includes('The file picker was cancelled by the user'))
    )) return null;
    throw error;
  }
  return readAudioCopy(entry, async uri => {
    const source = new File(uri);
    const extension = source.extension.toLowerCase();
    const basename = Array.from(title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().replace(/^\.+|[. ]+$/g, '')).slice(0, 70).join('') || '拾音';
    const name = basename.toLowerCase().endsWith(extension) ? basename : basename + extension;
    const mime = /^audio\/[\w.+-]+$/i.test(source.type) ? source.type : 'application/octet-stream';
    const target = directory.createFile(name, mime);
    try {
      const input = source.open(FileMode.ReadOnly);
      try {
        const output = target.open(FileMode.WriteOnly);
        try {
          for (let remaining = entry.bytes; remaining > 0;) {
            const chunk = await input.readBytes(Math.min(remaining, 256 * 1024));
            if (!chunk.length) throw new Error('音频副本读取不完整。');
            await output.writeBytes(chunk);
            remaining -= chunk.length;
          }
        } finally { output.close(); }
      } finally { input.close(); }
      if (target.size !== entry.bytes) throw new Error('导出的文件不完整。');
      return target.name || name;
    } catch (error) {
      try { target.delete(); } catch { /* The destination provider may no longer be available. */ }
      throw error;
    }
  });
}
