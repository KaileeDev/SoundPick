import * as Sharing from 'expo-sharing';

export async function installUpdate(uri: string) {
  if (!await Sharing.isAvailableAsync()) throw new Error('此设备无法打开系统分享面板。');
  await Sharing.shareAsync(uri, { dialogTitle: '保存更新或交给安装工具打开' });
}
