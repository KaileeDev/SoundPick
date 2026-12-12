import type { AudioInventoryEntry } from './offline-state';

// Android provides a system picker for copying audio into shared storage.
export async function exportAudioCopy(_entry: AudioInventoryEntry, _title: string): Promise<string | null> {
  throw new Error('此设备暂不支持导出音频副本。');
}
