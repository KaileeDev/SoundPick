import React, { forwardRef, useImperativeHandle, useRef } from 'react';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform, View } from 'react-native';
import WebView from 'react-native-webview';
import { runtimeHTML } from './html';
import { RuntimeHandle, RuntimeProps } from './types';

const sourceBridge = Platform.OS === 'android'
  ? requireOptionalNativeModule<{ post(tag: number, json: string): Promise<boolean> }>('SoundPickSource')
  : null;

export const SourceRuntimeHost = forwardRef<RuntimeHandle, RuntimeProps>(function SourceRuntimeHost({ onMessage, onFailure }, ref) {
  const web = useRef<WebView<unknown>>(null);
  const target = useRef<number | null>(null);
  useImperativeHandle(ref, () => ({ post: message => {
    const json = JSON.stringify(message);
    const tag = target.current;
    if (sourceBridge && tag != null && (message.kind === 'request' || message.kind === 'http-result' || message.kind === 'reset-http' || message.kind === 'timeout')) {
      // Android suspends React view commands in the background. Both legs
      // of a resolution must reach the same isolated WebView without a frame.
      const failed = () => {
        if (web.current && target.current === tag) onFailure('音源运行环境已断开，请重新启用。');
      };
      void sourceBridge.post(tag, json).then(sent => { if (!sent) failed(); }, failed);
      return;
    }
    web.current?.injectJavaScript(`globalThis.__lxDispatch(${json});true;`);
  } }), [onFailure]);
  return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }}>
    <WebView<unknown> ref={web} source={{ html: runtimeHTML, baseUrl: 'about:blank' }} originWhitelist={['*']} javaScriptEnabled domStorageEnabled={false} cacheEnabled={false} incognito sharedCookiesEnabled={false} thirdPartyCookiesEnabled={false} allowFileAccess={false} allowUniversalAccessFromFileURLs={false} allowFileAccessFromFileURLs={false} javaScriptCanOpenWindowsAutomatically={false} onShouldStartLoadWithRequest={r => r.url === 'about:blank'} onLoadEnd={() => web.current?.injectJavaScript('globalThis.__lxDispatch({kind:"ping"});true;')} onMessage={event => {
      const data = event.nativeEvent as typeof event.nativeEvent & { target?: number };
      if (typeof data.target === 'number') target.current = data.target;
      try {
        if (data.data.length <= 3 * 1024 * 1024) onMessage(JSON.parse(data.data));
        else onFailure('音源消息过大');
      } catch { onFailure('无法读取音源消息'); }
    }} onError={() => onFailure('音源运行环境启动失败，请重新启用。')} onContentProcessDidTerminate={() => onFailure('音源运行已停止，请重新启用。')} />
  </View>;
});
