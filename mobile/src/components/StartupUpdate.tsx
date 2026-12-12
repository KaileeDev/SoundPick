import React from 'react';
import { Alert, AppState, Linking, Platform } from 'react-native';
import { expo } from '../../app.json';
import { checkRelease, packages } from '../lib/app-update';
import { isMac } from '../lib/desktop';

let prompted = false;

export function StartupUpdate() {
  React.useEffect(() => {
    if (Platform.OS === 'web' || prompted) return;
    const target = isMac ? 'mac' : Platform.OS === 'android' ? 'android' :
      ('extra' in expo && (expo.extra as { legacyUpdate?: boolean })?.legacyUpdate) ? 'legacy' : 'ios';
    const request = new AbortController();
    const timeout = setTimeout(() => request.abort(), 6000);
    void checkRelease(expo.version, target, request.signal).then(update => {
      clearTimeout(timeout);
      if (!update || prompted || request.signal.aborted || AppState.currentState !== 'active') return;
      prompted = true;
      Alert.alert('拾音 ' + update.version + ' 可以更新了',
        '当前版本 ' + expo.version + '。可前往 GitHub 查看更新内容并下载 ' + packages[target] + '。', [
          { text: '稍后再说', style: 'cancel' },
          { text: '查看更新', onPress: () => {
            void Linking.openURL(update.url).catch(() => Alert.alert('无法打开浏览器', update.url));
          } },
        ], { cancelable: true });
    });
    return () => { clearTimeout(timeout); request.abort(); };
  }, []);
  return null;
}
