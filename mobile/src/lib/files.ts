import { Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { audioAssets } from '../data/catalog';
import { Track } from './model';
import { decodePlaylistFile } from './playlist-import';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { storedAudio } from './audio-files';
export { deleteLocalAudio } from './audio-files';
export const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
export async function resolveAudio(track: Track): Promise<number | string | null> {
  if (track.source === 'demo') return audioAssets[track.id] ?? null;
  const local = await storedAudio(track.id);
  return local?.uri || (track.source === 'url' ? track.url ?? null : null);
}

export async function pickBackup(): Promise<string | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
  if (result.canceled) return null;
  if ((result.assets[0].size ?? 0) > 18 * 1024 * 1024) throw new Error('备份文件超过 18 MB。');
  const asset = result.assets[0];
  const bytes = Platform.OS === 'web' ? new Uint8Array(await (asset.file ?? await (await fetch(asset.uri)).blob()).arrayBuffer()) : await new File(asset.uri).bytes();
  return decodePlaylistFile(bytes);
}

export async function exportBackup(text: string, title = '拾音歌单') {
  const name = `${title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 60)}-${new Date().toISOString().slice(0, 10)}.json`;
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } else {
    const file = new File(Paths.cache, name); file.write(text);
    if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType: 'application/json', UTI: 'public.json' });
    else throw new Error('这台设备暂不支持分享文件。');
  }
}

/** Embed a small JPEG so custom covers work offline and travel with the playlist. */
export async function pickPlaylistCover(): Promise<string | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: ['image/jpeg', 'image/png', 'image/webp'], copyToCacheDirectory: true });
  if (result.canceled) return null;
  const asset = result.assets[0];
  if ((asset.size ?? 0) > 10 * 1024 * 1024) throw new Error('封面图片不能超过 10 MiB。');
  const context = ImageManipulator.manipulate(asset.uri);
  try {
    const original = await context.renderAsync();
    try {
      if (original.width * original.height > 40_000_000) throw new Error('封面图片尺寸过大，请选择较小的图片。');
      const side = Math.min(original.width, original.height);
      for (const [size, compress] of [[192, .65], [144, .5], [96, .4]]) {
        context.reset().crop({ originX: Math.floor((original.width - side) / 2), originY: Math.floor((original.height - side) / 2), width: side, height: side }).resize({ width: size, height: size });
        const rendered = await context.renderAsync();
        try {
          const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress, base64: true });
          if (saved.base64 && saved.base64.length <= 12_000) return `data:image/jpeg;base64,${saved.base64}`;
        } finally { rendered.release(); }
      }
      throw new Error('图片压缩后仍然过大，请选择更简洁的封面。');
    } finally { original.release(); }
  } finally { context.release(); }
}

