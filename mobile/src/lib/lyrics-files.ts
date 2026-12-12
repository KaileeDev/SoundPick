import { Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { decodeLyricsBytes, MAX_LYRIC_BYTES } from './lyrics';

/** Pick text only; contents stay on this device and are never sent to a lyrics service. */
export async function pickLocalLyrics(): Promise<{ name: string; text: string } | null> {
  const picked = await DocumentPicker.getDocumentAsync({ type: '*/*', multiple: false, copyToCacheDirectory: true });
  if (picked.canceled) return null;
  const asset = picked.assets[0];
  if (!/\.(?:lrc|txt)$/i.test(asset.name)) throw new Error('请选择 .lrc 歌词文件，或 .txt 纯文本歌词。');
  if ((asset.size ?? 0) > MAX_LYRIC_BYTES) throw new Error('歌词文件不能超过 256 KiB。');
  const bytes = Platform.OS === 'web'
    ? new Uint8Array(await (asset.file ?? await (await fetch(asset.uri)).blob()).arrayBuffer())
    : await new File(asset.uri).bytes();
  return { name: asset.name, text: decodeLyricsBytes(bytes) };
}
