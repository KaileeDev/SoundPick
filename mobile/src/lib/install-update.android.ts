import { startActivityAsync } from 'expo-intent-launcher';
import { getContentUriAsync } from 'expo-file-system/legacy';

export async function installUpdate(uri: string) {
  await startActivityAsync('android.intent.action.VIEW', {
    data: await getContentUriAsync(uri),
    type: 'application/vnd.android.package-archive',
    flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
  });
}
