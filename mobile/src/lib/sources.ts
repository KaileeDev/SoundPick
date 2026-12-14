import { sha256 } from '@noble/hashes/sha2.js';
import { utf8Bytes } from './model';

export const SOURCE_COUNT_LIMIT = 50;
export const SOURCE_LIMIT = 2 * 1024 * 1024;
export const platformNames: Record<string, string> = { kw: '酷我音乐', kg: '酷狗音乐', tx: 'QQ 音乐', wy: '网易云音乐', mg: '咪咕音乐', local: '本地音乐' };
export const qualities = ['128k', '320k', 'flac', 'flac24bit'] as const;
export type SourceScript = { id: string; name: string; description: string; author: string; version: string; homepage: string; code: string; importedAt: number; originURL?: string };
export type SourceDefinition = { name: string; type: 'music'; actions: string[]; qualitys: string[] };
export type SourceDefinitions = Record<string, SourceDefinition>;
export type SourceStatus = 'off' | 'loading' | 'ready' | 'error';

export function selectSourceQuality(advertised: string[], preferred: string, musicInfo: Record<string, unknown>): string {
  const types = Array.isArray(musicInfo.types) ? musicInfo.types.flatMap(t => t && typeof t === 'object' && typeof t.type === 'string' ? [t.type] : []) : [];
  const known = new Set([...types, ...Object.keys(musicInfo._types && typeof musicInfo._types === 'object' ? musicInfo._types : {})].filter(q => qualities.includes(q as typeof qualities[number])));
  const available = advertised.filter(q => !known.size || known.has(q));
  if (!available.length) throw new Error('当前音源不支持这首歌的可用音质，请换一个音源或版本。');
  if (available.includes(preferred)) return preferred;
  const rank = Math.max(0, qualities.indexOf(preferred as typeof qualities[number]));
  return [...qualities].slice(0, rank + 1).reverse().find(q => available.includes(q)) || available[0];
}

export function parseSource(code: string, filename: string): SourceScript {
  if (!/\.js$/i.test(filename)) throw new Error('请选择洛雪自定义音源的 .js 文件。MP3 等歌曲请使用“导入本地音乐”。');
  if (!code.trim() || utf8Bytes(code) > SOURCE_LIMIT) throw new Error('音源文件为空，或超过 2 MB。');
  if (code.includes('\u0000') || code.includes('\ufffd')) throw new Error('文件编码无法读取，请使用 UTF-8 格式的 .js 音源。');
  const header = /^\s*\uFEFF?\s*\/\*[*!]?([\s\S]*?)\*\//.exec(code)?.[1];
  if (!header) throw new Error('这不是有效的洛雪音源：文件开头缺少音源信息注释。');
  const field = (name: string, limit: number) => (new RegExp(`^\\s*\\*?\\s*@${name}\\s+([^\\r\\n]*)`, 'm').exec(header)?.[1] || '').trim().slice(0, limit);
  const name = field('name', 80);
  if (!name) throw new Error('音源缺少 @name 名称，无法导入。');
  // UTF-8 input is encoded explicitly, keeping Hermes independent of TextEncoder.
  const bytes = Uint8Array.from(unescape(encodeURIComponent(code)), c => c.charCodeAt(0));
  return { id: `source-${Array.from(sha256(bytes), b => b.toString(16).padStart(2, '0')).join('')}`, name, description: field('description', 500), author: field('author', 100), version: field('version', 50), homepage: field('homepage', 2048), code, importedAt: Date.now() };
}

export function validateDefinitions(input: unknown): SourceDefinitions {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('音源初始化格式错误：缺少 sources。');
  const result: SourceDefinitions = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === 'local' || !Object.hasOwn(platformNames, key) || !value || typeof value !== 'object') continue;
    const item = value as Record<string, unknown>;
    if (item.type !== 'music' || !Array.isArray(item.actions) || !item.actions.includes('musicUrl') || !Array.isArray(item.qualitys)) continue;
    const qualitys = qualities.filter(q => (item.qualitys as unknown[]).includes(q));
    if (key !== 'local' && !qualitys.length) continue;
    result[key] = { name: typeof item.name === 'string' ? item.name.slice(0, 80) : platformNames[key], type: 'music', actions: ['musicUrl'], qualitys };
  }
  if (!Object.keys(result).length) throw new Error('音源没有声明可用的在线音乐平台和音质。暂不支持仅提供 local 歌词/封面扩展的脚本。');
  return result;
}

export function decodeStoredSources(raw: string | null): { scripts: SourceScript[]; activeId: string | null } {
  if (!raw) return { scripts: [], activeId: null };
  const parsed = JSON.parse(raw);
  if (parsed.version !== 1 || !Array.isArray(parsed.scripts) || parsed.scripts.length > SOURCE_COUNT_LIMIT) throw new Error('音源存储格式无效');
  const scripts = parsed.scripts.map((s: SourceScript) => {
    if (!s || typeof s.code !== 'string') throw new Error('音源文件已损坏');
    const script = parseSource(s.code, 'source.js');
    if (script.id !== s.id) throw new Error('音源校验失败');
    return { ...script, importedAt: typeof s.importedAt === 'number' ? s.importedAt : script.importedAt, ...(typeof s.originURL === 'string' && s.originURL.length <= 4096 ? { originURL: s.originURL } : {}) };
  });
  return { scripts, activeId: scripts.some((s: SourceScript) => s.id === parsed.activeId) ? parsed.activeId : null };
}
