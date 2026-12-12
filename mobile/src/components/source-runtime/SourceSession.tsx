import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import { Track } from '../../lib/model';
import { sourceHTTP, sourceURL } from '../../lib/source-http';
import { selectSourceQuality, SourceDefinitions, SourceScript, validateDefinitions } from '../../lib/sources';
import { SourceRuntimeHost } from './SourceRuntimeHost';
import { RuntimeHandle, RuntimeMessage } from './types';

type Pending = { resolve: (value: string) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };
export type SourceSessionHandle = { identity: object; resolve: (track: Track, quality: string, exclusive?: boolean) => Promise<string>; cancel: () => void };
type Props = { script: SourceScript; onReady: (definitions: SourceDefinitions) => void; onFailure: (message: string, stage?: 'init' | 'resolve') => void; onUpdate: (message: string) => void };
const messageOf = (e: unknown) => e instanceof Error ? e.message : '音源请求失败';

export const SourceSession = forwardRef<SourceSessionHandle, Props>(function SourceSession({ script, onReady, onFailure, onUpdate }, ref) {
  const host = useRef<RuntimeHandle>(null), alive = useRef(true), nextId = useRef(0);
  const identity = useRef({});
  const definitions = useRef<SourceDefinitions>({}), pending = useRef(new Map<string, Pending>()), http = useRef(new Map<string, AbortController>());
  const initTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const fail = useCallback((message: string, stage?: 'init' | 'resolve') => { if (alive.current) onFailure(message, stage || (Object.keys(definitions.current).length ? 'resolve' : 'init')); }, [onFailure]);
  useEffect(() => {
    alive.current = true;
    if (!Object.keys(definitions.current).length) {
      initTimer.current = setTimeout(() => fail('音源初始化超时，请检查网络或换一个音源。'), 25000);
    }
    const requests = pending.current, network = http.current;
    return () => {
      alive.current = false; clearTimeout(initTimer.current);
      // React reattaches the same worker synchronously during Fast Refresh.
      void Promise.resolve().then(() => {
        if (alive.current) return;
        for (const p of requests.values()) { clearTimeout(p.timer); p.reject(new Error('音源已切换或停用，请重新播放。')); }
        requests.clear(); for (const c of network.values()) c.abort(); network.clear();
      });
    };
  }, [fail]);
  useImperativeHandle(ref, () => ({
    identity: identity.current,
    cancel: () => {
      if (!pending.current.size) return;
      for (const p of pending.current.values()) { clearTimeout(p.timer); p.reject(new Error('播放请求已取消')); }
      pending.current.clear(); for (const c of http.current.values()) c.abort(); http.current.clear();
    },
    resolve: async (track, preferred, exclusive = true) => {
      const platform = track.platform, definition = platform && definitions.current[platform];
      if (!platform || !definition) throw new Error('当前音源不支持这首歌的平台，请在设置中切换音源。');
      if (!track.musicInfo) throw new Error('歌曲缺少平台信息，请重新搜索添加。');
      const quality = selectSourceQuality(definition.qualitys, preferred, track.musicInfo);
      const id = `play-${++nextId.current}`;
      // A newer play request cancels the old result and its network activity.
      if (exclusive) {
        for (const p of pending.current.values()) { clearTimeout(p.timer); p.reject(new Error('已切换歌曲')); }
        pending.current.clear(); for (const c of http.current.values()) c.abort(); http.current.clear();
      }
      return new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.current.delete(id); if (exclusive) { for (const c of http.current.values()) c.abort(); http.current.clear(); }
          reject(new Error('音源解析超时，请重试或切换音源。'));
          if (exclusive) fail('音源解析超时，已停止运行。请重新启用或更换音源。', 'resolve');
        }, 25000);
        pending.current.set(id, { resolve, reject, timer });
        host.current?.post({ kind: 'request', id, payload: { source: platform, action: 'musicUrl', info: { type: quality, musicInfo: track.musicInfo } } });
      });
    },
  }), [fail]);
  const receive = useCallback((message: RuntimeMessage) => {
    if (!alive.current) return;
    if (message.kind === 'boot') {
      // Each new worker needs the script. The worker itself ignores duplicate init messages.
      const { code, id: _id, importedAt: _date, ...info } = script;
      host.current?.post({ kind: 'init', payload: { code, info } });
    } else if (message.kind === 'initialized') {
      try { definitions.current = validateDefinitions(message.payload?.sources); clearTimeout(initTimer.current); onReady(definitions.current); }
      catch (e) { fail(messageOf(e)); }
    } else if (message.kind === 'fatal') fail(`音源运行失败：${String(message.error || '未知错误').slice(0, 400)}`);
    else if (message.kind === 'update' && typeof message.payload?.log === 'string') onUpdate(message.payload.log);
    else if (message.kind === 'result' && message.id) {
      const p = pending.current.get(message.id); if (!p) return;
      pending.current.delete(message.id); clearTimeout(p.timer);
      if (message.error) { p.reject(new Error(`音源解析失败：${message.error}`)); return; }
      try { if (typeof message.payload !== 'string' || !message.payload.trim()) throw new Error('音源未返回有效的音频链接'); p.resolve(sourceURL(message.payload)); }
      catch (e) { p.reject(new Error(messageOf(e))); }
    } else if (message.kind === 'cancel-http' && message.id) { http.current.get(message.id)?.abort(); http.current.delete(message.id); }
    else if (message.kind === 'http' && message.id) {
      const id = message.id;
      if (http.current.size >= 12 || http.current.has(id)) { host.current?.post({ kind: 'http-result', id, error: '音源同时发起的请求过多' }); return; }
      const controller = new AbortController(); http.current.set(id, controller);
      void sourceHTTP(message.payload?.url, message.payload?.options || {}, controller.signal).then(payload => {
        if (alive.current && !controller.signal.aborted) host.current?.post({ kind: 'http-result', id, payload });
      }, e => { if (alive.current) host.current?.post({ kind: 'http-result', id, error: controller.signal.aborted ? '音源网络请求已取消' : `音源网络请求失败：${messageOf(e)}` }); }).finally(() => { if (http.current.get(id) === controller) http.current.delete(id); });
    }
  }, [script, onReady, onUpdate, fail]);
  return <SourceRuntimeHost ref={host} onMessage={receive} onFailure={fail} />;
});
