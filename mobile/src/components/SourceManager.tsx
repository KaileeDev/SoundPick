import { useTheme } from '../state/ThemeContext';
import React, { useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Check, FileCode2, Plus, Power, RefreshCw, Trash2, AudioLines, ArrowUpRight, Link, Info, Undo2 } from 'lucide-react-native';
import { router } from 'expo-router';
import { updateSearchPreferences } from '../lib/search-store';
import { useSources } from '../state/SourcesContext';
import { SOURCE_COUNT_LIMIT, platformNames, qualities, SourceScript } from '../lib/sources';
import { Button, Field, IconButton, Label, Sheet } from './ui';
import { stageNames } from '../lib/source-diagnostics';
import { sourceUpdateURL } from '../lib/source-download';

export const qualityNames: Record<string, string> = { '128k': '标准', '320k': '高品质', flac: '无损', flac24bit: 'Hi-Res' };
export function SourceManager() {
  const { colors, ui } = useTheme();
  const source = useSources(), [removing, setRemoving] = useState<SourceScript | null>(null);
  const [summary, setSummary] = useState('');
  const [linkForm, setLinkForm] = useState<'import' | SourceScript | null>(null), [url, setURL] = useState('');
  const [details, setDetails] = useState<SourceScript | null>(null);
  const openLink = (script: 'import' | SourceScript) => {
    source.dismissUpdate();
    const address = script === 'import' ? '' : sourceUpdateURL(script.originURL);
    setURL(address);
    setLinkForm(script);
    if (script !== 'import' && address) void source.checkUpdate(script.id, address);
  };
  const closeLink = () => {
    if (source.busy) return;
    source.dismissUpdate();
    setLinkForm(null);
  };
  const submitLink = async () => {
    if (linkForm === 'import') {
      if (await source.importURL(url)) setLinkForm(null);
    } else if (linkForm) {
      await source.checkUpdate(linkForm.id, url);
    }
  };
  const applyLinkUpdate = async () => {
    if (await source.applyUpdate()) setLinkForm(null);
  };
  const preview = linkForm && linkForm !== 'import' && source.pendingUpdate?.previous.id === linkForm.id ? source.pendingUpdate : null;
  return <View style={{ gap: 18, marginBottom: 32 }}>
    <View style={[ui.row, { gap: 12, flexWrap: 'wrap', justifyContent: 'space-between' }]}><View style={{ gap: 6 }}><Label accessibilityRole="header" style={ui.sectionTitle}>自定义音源</Label><Label style={ui.muted}>已保存 {source.scripts.length} / {SOURCE_COUNT_LIMIT} 个。ZIP 批量导入保留同名音源，不自动启用。</Label></View><View style={[ui.row, { gap: 8, flexWrap: 'wrap' }]}><Button icon={Plus} onPress={() => void source.importFile()} disabled={!source.ready} loading={source.busy}>导入 .js 音源</Button><Button variant="secondary" disabled={!source.ready || source.busy} onPress={async () => { setSummary(''); setSummary(await source.importArchive()); }}>导入 ZIP</Button><Button icon={Link} variant="secondary" onPress={() => openLink('import')} disabled={!source.ready || source.busy}>链接导入</Button></View></View>
    {!!summary && <Label accessibilityLiveRegion="polite" style={ui.muted}>{summary}</Label>}
    {!source.scripts.length && <View style={{ backgroundColor: colors.canvas, borderRadius: 16, padding: 24, gap: 12 }}><View style={[ui.row, { gap: 12 }]}><FileCode2 color={colors.blue} size={26} strokeWidth={1.5} /><Label style={{ fontWeight: '600' }}>把喜欢的音源带进来</Label></View><Label style={ui.muted}>单独导入 .js 文件后自动启用。歌曲搜索与播放会使用当前音源。</Label></View>}
    {source.scripts.map(script => {
      const active = source.active?.id === script.id;
      const color = active && source.status === 'ready' ? colors.green : active && source.status === 'error' ? colors.red : colors.muted;
      const status = !active ? '已导入 · 未启用' : source.status === 'ready' ? '初始化成功' : source.status === 'loading' ? '正在初始化…' : '音源未就绪';
      const played = source.checks.filter(c => c.sourceId === script.id && c.stage === 'playback' && c.ok);
      return <View key={script.id} style={{ borderWidth: 1, borderColor: active ? colors.blue : colors.line, borderRadius: 16, padding: 20, gap: 14, backgroundColor: active ? colors.blueLight : colors.bg }}>
        <View style={[ui.row, { gap: 12 }]}><View style={{ backgroundColor: active ? colors.blueLight : colors.canvas, borderRadius: 12, padding: 11 }}><FileCode2 size={24} color={active ? colors.blue : colors.muted} strokeWidth={1.5} /></View><View style={{ flex: 1, gap: 3 }}><Label style={{ fontWeight: '600' }}>{script.name}</Label><Label style={{ fontSize: 12, color: colors.muted }}>{[script.version && `v${script.version}`, script.author].filter(Boolean).join(' · ') || '自定义音源'}</Label></View><IconButton icon={Trash2} label={`移除音源 ${script.name}`} onPress={() => setRemoving(script)} disabled={source.busy} size={18} /></View>
        {!!script.description && <Label style={ui.muted}>{script.description}</Label>}
        <View style={[ui.row, { flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' }]}><View style={[ui.row, { gap: 6 }]}>{active && source.status === 'loading' ? <ActivityIndicator color={colors.blue} size="small" /> : <View style={{ backgroundColor: color, width: 6, height: 6, borderRadius: 3 }} />}<Label style={{ color, fontSize: 12 }}>{status}</Label></View><View style={[ui.row, { gap: 6 }]}>{active && source.status === 'error' && <Button icon={RefreshCw} variant="secondary" onPress={source.retry} disabled={source.busy}>重试</Button>}<Button icon={Power} variant={active ? 'ghost' : 'secondary'} onPress={() => void source.enable(active ? null : script.id)} disabled={source.busy}>{active ? '停用' : '启用'}</Button></View></View>
        {active && source.status === 'ready' && <View style={[ui.row, { flexWrap: 'wrap', gap: 8 }]}>{Object.keys(source.definitions).map(key => <View key={key} style={{ backgroundColor: colors.bg, borderRadius: 6, paddingHorizontal: 9, paddingVertical: 4 }}><Label style={{ fontSize: 11, color: colors.muted }}>{platformNames[key]}</Label></View>)}<Pressable accessibilityRole="button" onPress={() => { updateSearchPreferences({ mode: 'online' }); router.navigate('/search'); }} style={[ui.row, { gap: 4, minHeight: 44, marginLeft: 'auto' }]}><Label style={{ color: colors.blue, fontSize: 13 }}>去搜索音乐</Label><ArrowUpRight size={15} color={colors.blue} /></Pressable></View>}
        <Label style={{ color: colors.muted, fontSize: 12 }}>{played.length ? `检测到音频进度：${played.map(c => platformNames[c.platform || ''] || '在线音乐').join('、')}（曲目与原唱未核验）` : '尚未验证实际播放。初始化成功不代表每首歌都能播放。'}</Label>
        <View style={[ui.row, { flexWrap: 'wrap', gap: 8 }]}><Button icon={Info} variant="ghost" onPress={() => setDetails(script)}>诊断详情</Button><Button icon={RefreshCw} variant="ghost" disabled={source.busy} onPress={() => openLink(script)}>检查更新</Button>{source.previous[script.id] && <Button icon={Undo2} variant="ghost" disabled={source.busy} onPress={() => void source.rollback(script.id)}>恢复上一版</Button>}</View>
      </View>;
    })}
    {!!source.error && <Label accessibilityRole="alert" style={{ color: colors.red, fontSize: 13, lineHeight: 22 }}>{source.error}</Label>}
    {!!source.update && <View style={{ padding: 15, backgroundColor: colors.canvas, borderRadius: 12, gap: 5 }}><Label style={{ fontSize: 13, fontWeight: '600' }}>音源更新提示</Label><Label style={ui.muted}>{source.update}</Label></View>}
    {!!source.scripts.length && <View style={{ gap: 9 }}><Label style={{ fontSize: 13, fontWeight: '600' }}>优先音质</Label><View style={[ui.row, { flexWrap: 'wrap', gap: 8 }]}>{qualities.map(q => <Pressable key={q} accessibilityRole="button" accessibilityLabel={`${qualityNames[q]}音质`} accessibilityState={{ selected: source.quality === q }} disabled={source.busy} onPress={() => void source.setQuality(q)} style={[ui.row, { gap: 5, minHeight: 44, paddingHorizontal: 13, borderRadius: 22, backgroundColor: source.quality === q ? colors.blueLight : colors.canvas }]}>{source.quality === q && <Check size={14} color={colors.blue} />}<Label style={{ fontSize: 12, color: source.quality === q ? colors.blue : colors.muted }}>{qualityNames[q]}</Label></Pressable>)}</View><Label style={{ color: colors.muted, fontSize: 12 }}>可用音质取决于音源与歌曲；缺少所选音质时自动降级。</Label></View>}
    <Label style={{ fontSize: 12, lineHeight: 20, color: colors.muted }}>请导入你信任的音源。脚本只保存在此设备，换设备需单独导入；歌单与收藏可以同步。</Label>
    <Sheet visible={!!removing} title="移除这个音源？" onClose={() => setRemoving(null)}><Label>「{removing?.name}」将从此设备移除，歌单和收藏会保留。</Label><Button icon={Trash2} onPress={() => { if (removing) void source.remove(removing.id); setRemoving(null); }} style={{ backgroundColor: colors.redLight, borderColor: colors.red }}>确认移除</Button><Button variant="ghost" onPress={() => setRemoving(null)}>保留音源</Button></Sheet>
    <Sheet visible={!!linkForm} title={preview ? '发现音源文件更新' : linkForm === 'import' ? '通过链接导入' : '检查音源更新'} onClose={closeLink}>
      {preview ? <>
        <Label>{preview.previous.name} · {preview.previous.version || '未标版本'} → {preview.next.name} · {preview.next.version || '未标版本'}</Label>
        <Label style={ui.muted}>应用后会重新初始化音源，并保留上一版供恢复。</Label>
        <Button loading={source.busy} onPress={() => void applyLinkUpdate()}>应用更新并启用</Button>
        <Button variant="ghost" disabled={source.busy} onPress={closeLink}>保留当前版本</Button>
      </> : <>
        <Label style={ui.muted}>{linkForm === 'import' ? '粘贴你信任的 .js 原始文件链接。下载并导入后会启用脚本。' : '填写发布者提供的最新版 .js 下载链接。固定版本的文件可能始终返回同一份脚本。'}</Label>
        <Field label="音源下载链接" placeholder="https://example.com/source.js" value={url} onChangeText={setURL} editable={!source.busy} autoCapitalize="none" autoCorrect={false} keyboardType="url" maxLength={4096} />
        {linkForm !== 'import' && !!source.update && <Label accessibilityLiveRegion="polite">{source.update}</Label>}
        <Button icon={linkForm === 'import' ? Link : RefreshCw} loading={source.busy} onPress={() => void submitLink()} disabled={!url.trim()}>{linkForm === 'import' ? '下载并启用' : '检查文件更新'}</Button>
      </>}
      {!!source.error && <Label accessibilityRole="alert" style={{ color: colors.red }}>{source.error}</Label>}
    </Sheet>
    <Sheet visible={!!details} title="音源诊断" onClose={() => setDetails(null)}>
      <Label style={{ fontWeight: '600' }}>{details?.name}</Label><Label style={ui.muted}>记录各阶段最近一次结果。播放记录只检测音频进度，不核验歌曲身份、原唱或版本。</Label>
      {source.checks.filter(c => c.sourceId === details?.id).slice().reverse().map(c => <View key={`${c.stage}:${c.platform}`} style={{ gap: 5, paddingVertical: 8 }}><Label style={{ color: c.ok ? colors.green : colors.red }}>{stageNames[c.stage]}{c.platform ? ` · ${platformNames[c.platform] || c.platform}` : ''} · {c.ok ? '成功' : '失败'}</Label><Label>{c.message}</Label><Label style={ui.muted}>{new Date(c.at).toLocaleString()}</Label></View>)}
      {!source.checks.some(c => c.sourceId === details?.id) && <Label style={ui.muted}>尚无记录，启用音源后搜索并播放一首歌曲即可开始验证。</Label>}
      <View style={[ui.row, { gap: 8, flexWrap: 'wrap' }]}><Button onPress={() => { if (details) { if (source.active?.id === details.id) source.retry(); else void source.enable(details.id); } setDetails(null); }} disabled={source.busy}>重新初始化</Button><Button variant="secondary" onPress={() => { setDetails(null); }}>切换其他音源</Button></View>
    </Sheet>
  </View>;
}

export function SourceShortcut() {
  const { colors, ui } = useTheme();
  const source = useSources();
  return <Pressable accessibilityRole="button" accessibilityLabel="管理自定义音源" onPress={() => router.navigate('/settings')} style={[ui.row, { marginBottom: 24, gap: 11, paddingVertical: 13, paddingHorizontal: 17, borderRadius: 12, backgroundColor: colors.canvas }]}><AudioLines size={19} color={colors.blue} /><View style={{ flex: 1 }}><Label style={{ fontSize: 13, fontWeight: '500' }}>{source.status === 'ready' ? source.active?.name : '导入洛雪音源，搜索更多音乐'}</Label><Label style={{ fontSize: 11, color: colors.muted, lineHeight: 18 }}>{source.status === 'ready' ? '初始化成功 · 搜索歌曲后验证播放' : '支持文件与链接导入'}</Label></View><ArrowUpRight size={17} color={colors.muted} /></Pressable>;
}
