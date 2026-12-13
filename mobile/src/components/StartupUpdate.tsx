import React, { useEffect, useRef, useState } from 'react';
import { AppState, Modal, Platform, Pressable, Text, View } from 'react-native';
import { expo } from '../../app.json';
import { checkRelease } from '../lib/app-update';
import { downloadUpdate, verifyUpdate, Update } from '../lib/update-download';
import { installUpdate } from '../lib/install-update';
import { isMac } from '../lib/desktop';

const android = Platform.OS === 'android';
const target = isMac ? 'mac' : android ? 'android' :
  ('extra' in expo && (expo.extra as { legacyUpdate?: boolean })?.legacyUpdate) ? 'legacy' : 'ios';
const hint = android ? '下载校验后将打开系统安装器，请确认安装。' :
  isMac ? '下载后请保存 ZIP，解压后替换原应用。' : '下载后请在分享面板中选择 TrollStore，或先保存到文件。';

export function StartupUpdate() {
  const [update, setUpdate] = useState<Update | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [file, setFile] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const request = new AbortController();
    const timeout = setTimeout(() => request.abort(), 6000);
    void checkRelease(expo.version, target, request.signal).then(value => {
      clearTimeout(timeout);
      if (value && !request.signal.aborted && AppState.currentState === 'active') setUpdate(value);
    });
    return () => { clearTimeout(timeout); request.abort(); active.current?.abort(); };
  }, []);

  if (!update) return null;
  const close = () => { active.current?.abort(); setUpdate(null); };
  async function start(item: Update) {
    if (active.current) return;
    const task = new AbortController();
    active.current = task;
    setMessage('');
    try {
      if (!file) setProgress(0);
      const uri = file
        ? await verifyUpdate(file, item, task.signal, setProgress)
        : await downloadUpdate(item, task.signal, setProgress);
      if (task.signal.aborted) return;
      setFile(uri);
      setProgress(null);
      await installUpdate(uri);
    } catch (error) {
      if (!task.signal.aborted) {
        setFile('');
        setMessage(error instanceof Error && /[\u4e00-\u9fff]/.test(error.message) ? error.message : '更新失败，请检查网络和存储空间后重试。');
      }
    } finally {
      active.current = null;
      setProgress(null);
    }
  }
  const busy = progress !== null;
  return <Modal transparent animationType="fade" visible onRequestClose={close}>
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20, backgroundColor: '#000A' }}>
      <View style={{ width: '100%', maxWidth: 400, backgroundColor: '#1C1C1C', borderRadius: 24, padding: 22, gap: 14 }}>
        <Text accessibilityRole="header" style={{ fontSize: 21, color: '#FFF', fontWeight: '700' }}>拾音 {update.version} 可以更新了</Text>
        <Text style={{ color: '#BBB' }}>当前 {expo.version} · {(update.size / 1048576).toFixed(1)} MB</Text>
        <Text style={{ color: '#FFF', fontSize: 15 }}>{message || (busy ? progress === 100 ? '正在校验安装包…' : '正在下载 ' + progress + '%' : hint)}</Text>
        {busy && <View style={{ height: 4, backgroundColor: '#444' }}><View style={{ height: 4, width: (progress ?? 0) + '%' as `${number}%`, backgroundColor: '#1ED760' }} /></View>}
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
          <Pressable accessibilityRole="button" onPress={close} style={{ minHeight: 48, paddingHorizontal: 12, justifyContent: 'center' }}><Text style={{ color: '#FFF' }}>{busy ? progress === 100 ? '取消更新' : '取消下载' : '稍后再说'}</Text></Pressable>
          {!busy && <Pressable accessibilityRole="button" onPress={() => void start(update)} style={{ backgroundColor: '#1ED760', paddingHorizontal: 20, minHeight: 48, justifyContent: 'center', borderRadius: 24 }}><Text style={{ color: '#111', fontWeight: '700' }}>{file ? android ? '再次安装' : '重新打开' : message ? '重试' : '立即更新'}</Text></Pressable>}
        </View>
      </View>
    </View>
  </Modal>;
}
