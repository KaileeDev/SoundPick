import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { webRuntimeHTML } from './html';
import { RuntimeHandle, RuntimeProps } from './types';

export const SourceRuntimeHost = forwardRef<RuntimeHandle, RuntimeProps>(function SourceRuntimeHost({ onMessage, onFailure }, ref) {
  const frame = useRef<HTMLIFrameElement>(null);
  useImperativeHandle(ref, () => ({ post: message => frame.current?.contentWindow?.postMessage(message, '*') }), []);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || !event.data || typeof event.data !== 'object') return;
      try { if (JSON.stringify(event.data).length <= 3 * 1024 * 1024) onMessage(event.data); else onFailure('音源消息过大'); } catch { onFailure('无法读取音源消息'); }
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [onMessage, onFailure]);
  return <iframe ref={frame} title="音源隔离运行环境" aria-hidden tabIndex={-1} sandbox="allow-scripts" srcDoc={webRuntimeHTML} onLoad={() => frame.current?.contentWindow?.postMessage({ kind: 'ping' }, '*')} style={{ position: 'absolute', width: 1, height: 1, border: 0, opacity: 0, pointerEvents: 'none' }} />;
});
