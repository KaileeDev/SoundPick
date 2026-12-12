export type SourceStage = 'init' | 'resolve' | 'playback';
export type SourceCheck = { sourceId: string; stage: SourceStage; ok: boolean; at: number; message: string; platform?: string };
export const stageNames: Record<SourceStage, string> = { init: '初始化', resolve: '歌曲解析', playback: '实际播放' };

export function safeSourceMessage(value: unknown): string {
  return String(value instanceof Error ? value.message : value)
    .replace(/https?:\/\/[^\s"'<>]+/gi, value => { try { return `${new URL(value).origin}/…`; } catch { return '[请求地址]'; } })
    .replace(/((?:token|key|authorization|password)\s*[:=]\s*)[^\s,;]+/gi, '$1[已隐藏]')
    .slice(0, 500);
}
export function decodeChecks(raw: string | null): SourceCheck[] {
  try {
    const data: unknown = JSON.parse(raw || '[]');
    if (!Array.isArray(data)) return [];
    return data.filter((v): v is SourceCheck => !!v && typeof v.sourceId === 'string' && ['init', 'resolve', 'playback'].includes(v.stage) && typeof v.ok === 'boolean' && Number.isFinite(v.at) && typeof v.message === 'string' && (v.platform === undefined || typeof v.platform === 'string')).slice(-60).map(v => ({ ...v, message: safeSourceMessage(v.message) }));
  } catch { return []; }
}
