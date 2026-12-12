import React from 'react';
import { FlatList, Modal, View } from 'react-native';
import { Check, FileAudio, X } from 'lucide-react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AudioImportProgress } from '../lib/audio-files';
import { useTheme } from '../state/ThemeContext';
import { Button, IconButton, Label } from './ui';

export function AudioImportDialog({ visible, progress, busy, onCancel, onClose }: { visible: boolean; progress: AudioImportProgress; busy: boolean; onCancel: () => void; onClose: () => void }) {
  const { colors, ui, reduceMotion } = useTheme();
  if (!visible) return null;
  const counts = Object.fromEntries(['imported', 'duplicate', 'restored', 'failed'].map(status => [status, progress.items.filter(i => i.status === status).length]));
  return <Modal supportedOrientations={['portrait', 'portrait-upside-down', 'landscape', 'landscape-left', 'landscape-right']} visible animationType={reduceMotion ? 'none' : 'fade'} onRequestClose={busy ? onCancel : onClose}><SafeAreaProvider><SafeAreaView testID="audio-import-report" style={{ flex: 1, backgroundColor: colors.bg }}>
    <View style={[ui.row, { padding: 12, gap: 12, borderBottomWidth: 1, borderColor: colors.line }]}><FileAudio size={24} color={colors.blue} /><View style={ui.flex}><Label accessibilityRole="header" style={{ fontSize: 20, fontWeight: '600' }}>{busy ? '正在导入音乐' : progress.canceled ? '导入已停止' : '导入结果'}</Label><Label accessibilityLiveRegion="polite" style={ui.muted}>已处理 {progress.completed} / {progress.total} 个文件</Label></View><IconButton icon={X} label={busy ? '取消剩余导入' : '关闭导入结果'} onPress={busy ? onCancel : onClose} /></View>
    <View style={{ paddingHorizontal: 20, paddingVertical: 14, gap: 12 }}><View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: progress.total || 1, now: progress.completed }} style={{ height: 5, backgroundColor: colors.line, borderRadius: 4 }}><View style={{ width: `${progress.total ? progress.completed / progress.total * 100 : 0}%`, height: 5, borderRadius: 4, backgroundColor: colors.blue }} /></View>
      <View style={[ui.row, { flexWrap: 'wrap', gap: 16 }]}>{[['imported', '新增'], ['duplicate', '重复'], ['restored', '恢复副本'], ['failed', '失败']].map(([key, title]) => <Label key={key} style={{ fontSize: 13, color: key === 'failed' && counts[key] ? colors.red : colors.muted }}>{title} {counts[key]}</Label>)}</View>
      {busy && <Label numberOfLines={2} style={ui.muted}>正在读取：{progress.current}</Label>}{progress.canceled && <Label style={ui.muted}>已导入的文件保留；未处理的文件可重新选择。</Label>}
    </View>
    <FlatList data={progress.items} keyExtractor={(_item, index) => String(index)} initialNumToRender={12} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24, width: '100%', maxWidth: 1000, alignSelf: 'center' }} renderItem={({ item }) => <View style={{ paddingVertical: 14, borderBottomWidth: 1, borderColor: colors.line, gap: 6 }}><Label style={{ fontWeight: '600', color: item.status === 'failed' ? colors.red : colors.ink }}>{item.name}</Label><Label style={{ fontSize: 13, color: item.status === 'failed' ? colors.red : colors.muted }}>{item.status === 'imported' ? '已导入' : item.status === 'duplicate' ? '重复文件' : item.status === 'restored' ? '已恢复副本' : '失败'} · {item.message}</Label></View>} />
    <View style={{ padding: 16, borderTopWidth: 1, borderColor: colors.line }}>{busy ? <Button variant="secondary" onPress={onCancel}>取消剩余导入</Button> : <Button icon={Check} style={{ width: '100%', maxWidth: 520, alignSelf: 'center' }} onPress={onClose}>完成导入</Button>}</View>
  </SafeAreaView></SafeAreaProvider></Modal>;
}
