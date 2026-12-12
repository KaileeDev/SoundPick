import React, { forwardRef, useImperativeHandle, useRef } from 'react';
import { View } from 'react-native';
import WebView from 'react-native-webview';
import { runtimeHTML } from './html';
import { RuntimeHandle, RuntimeProps } from './types';

export const SourceRuntimeHost = forwardRef<RuntimeHandle, RuntimeProps>(function SourceRuntimeHost({ onMessage, onFailure }, ref) {
  const web = useRef<WebView<unknown>>(null);
  useImperativeHandle(ref, () => ({ post: message => web.current?.injectJavaScript(`globalThis.__lxDispatch(${JSON.stringify(message)});true;`) }), []);
  return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }}>
    <WebView<unknown> ref={web} source={{ html: runtimeHTML, baseUrl: 'about:blank' }} originWhitelist={['*']} javaScriptEnabled domStorageEnabled={false} cacheEnabled={false} incognito sharedCookiesEnabled={false} thirdPartyCookiesEnabled={false} allowFileAccess={false} allowUniversalAccessFromFileURLs={false} allowFileAccessFromFileURLs={false} javaScriptCanOpenWindowsAutomatically={false} onShouldStartLoadWithRequest={r => r.url === 'about:blank'} onLoadEnd={() => web.current?.injectJavaScript('globalThis.__lxDispatch({kind:"ping"});true;')} onMessage={event => { try { if (event.nativeEvent.data.length <= 3 * 1024 * 1024) onMessage(JSON.parse(event.nativeEvent.data)); else onFailure('音源消息过大'); } catch { onFailure('无法读取音源消息'); } }} onError={() => onFailure('音源运行环境启动失败，请重新启用。')} onContentProcessDidTerminate={() => onFailure('音源运行已停止，请重新启用。')} />
  </View>;
});
