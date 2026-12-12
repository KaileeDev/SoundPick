import { strFromU8 } from 'fflate';
import { Track, utf8Bytes } from './model';

export const MAX_LYRIC_BYTES = 256 * 1024;
export const MAX_LYRIC_LINES = 2000;
export const MAX_LYRIC_OFFSET = 30;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_TIME = 24 * 60 * 60;
export type LyricWord = { time: number; text: string };
export type LyricLine = { time: number; text: string; words?: LyricWord[] };
export type ParsedLyrics = { lines: LyricLine[]; plainText: string; synced: boolean; metadata: { title: string; artist: string; album: string; offsetMs: number }; warnings: string[] };
export type LyricsDocument = { text: string; parsed: ParsedLyrics; source: string; origin: 'platform' | 'local' | 'demo' };
export class LyricsError extends Error {
  constructor(message: string, readonly code: 'invalid' | 'empty' | 'unavailable' | 'network' | 'cancelled' | 'timeout' = 'unavailable') { super(message); this.name = code === 'cancelled' ? 'AbortError' : 'LyricsError'; }
}
const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown, limit = 512) => typeof value === 'string' || typeof value === 'number' ? String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, limit) : '';
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const cancelled = () => new LyricsError('歌词获取已取消。', 'cancelled');
const checkAbort = (signal?: AbortSignal) => { if (signal?.aborted) throw cancelled(); };

// Enhanced LRC uses absolute word starts. Preserve spacing and fall back to
// the complete readable line when timings are incomplete or out of order.
function wordCues(row: string, start: number, text: string): LyricWord[] | undefined {
  const matches = Array.from(row.matchAll(/<(\d{1,4}):([0-5]\d)(?:\.(\d{1,3}))?>/g));
  if (!matches.length || matches.length > 256) return;
  const cues: LyricWord[] = [];
  if (matches[0].index) cues.push({ time: start, text: row.slice(0, matches[0].index) });
  for (const [index, match] of matches.entries()) {
    const time = Number(match[1]) * 60 + Number(match[2]) + Number((match[3] ?? '').padEnd(3, '0')) / 1000;
    if (time < (cues.at(-1)?.time ?? start) || time > MAX_TIME) return;
    const value = row.slice(match.index! + match[0].length, matches[index + 1]?.index);
    if (value) cues.push({ time, text: value });
  }
  if (cues.length > 1 && cues.map(cue => cue.text).join('') === text) return cues;
}

/** LRC positive [offset:] advances lyrics, matching the LX parser's clock convention. */
export function parseLrc(input: string): ParsedLyrics {
  if (typeof input !== 'string' || utf8Bytes(input) > MAX_LYRIC_BYTES) throw new LyricsError('歌词文件超过 256 KiB。', 'invalid');
  const raw = input.replace(/^\uFEFF/, '').replace(/\r\n?|\u2028|\u2029/g, '\n');
  if (!raw.trim()) throw new LyricsError('歌词内容为空。', 'empty');
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(raw) || /^\s*(?:<!doctype|<html|<\?xml|\{\s*")/i.test(raw)) throw new LyricsError('这个文件不是可读取的文本歌词。请使用 UTF-8 或 UTF-16 的 LRC 文件。', 'invalid');
  const rows = raw.split('\n');
  if (rows.length > 4000 || rows.some(row => row.length > 4096)) throw new LyricsError('歌词行数或单行长度超出限制。', 'invalid');
  const metadata = { title: '', artist: '', album: '', offsetMs: 0 };
  const warnings = new Set<string>();
  for (const row of rows) {
    for (const match of row.matchAll(/\[(ti|ar|al|offset):([^\]]*)\]/gi)) {
      const key = match[1].toLowerCase(), value = match[2].trim();
      if (key === 'offset') {
        const offset = Number(value);
        if (/^[+-]?\d+$/.test(value) && Number.isSafeInteger(offset) && Math.abs(offset) <= 600_000) metadata.offsetMs = offset;
        else warnings.add('文件中的无效 offset 已忽略。');
      } else metadata[key === 'ti' ? 'title' : key === 'ar' ? 'artist' : 'album'] = value.slice(0, 512);
    }
  }
  const timed: LyricLine[] = [], plain: string[] = [];
  for (const row of rows) {
    let remainder = row.trim();
    const times: number[] = [];
    while (remainder.startsWith('[')) {
      const match = /^\[(\d{1,4}):([0-5]\d)(?:[.:](\d{1,3}))?\]/.exec(remainder);
      if (!match) break;
      const time = Number(match[1]) * 60 + Number(match[2]) + Number((match[3] ?? '').padEnd(3, '0')) / 1000;
      if (time > MAX_TIME) warnings.add('超过 24 小时的时间标记已忽略。');
      else times.push(time);
      remainder = remainder.slice(match[0].length).trimStart();
      if (times.length > 32 || timed.length + times.length > MAX_LYRIC_LINES) throw new LyricsError('歌词时间标记过多，最多支持 2,000 行。', 'invalid');
    }
    if (times.length) {
      const words = remainder.replace(/<\d{1,4}:[0-5]\d(?:\.\d{1,3})?>/g, '').trim();
      const cues = wordCues(remainder, times[0], words);
      for (const time of times) {
        const shift = time - times[0] - metadata.offsetMs / 1000;
        const line: LyricLine = { time: Math.max(0, time - metadata.offsetMs / 1000), text: words };
        if (cues) line.words = cues.map(cue => ({ ...cue, time: Math.max(0, cue.time + shift) }));
        timed.push(line);
      }
      if (words) plain.push(words);
    } else if (/^\[(?:ti|ar|al|by|offset|length|re|ve|id|language):/i.test(remainder)) {
      continue;
    } else if (/^\[\d{1,5}:/.test(remainder)) {
      warnings.add('格式无效的时间标记已忽略。');
    } else if (remainder) plain.push(remainder);
  }
  const byTime = new Map<number, string[]>(), byWord = new Map<number, LyricWord[]>();
  for (const line of timed) {
    const words = byTime.get(line.time) ?? [];
    if (!words.length && line.words) byWord.set(line.time, line.words);
    if (line.text && !words.includes(line.text)) words.push(line.text);
    byTime.set(line.time, words);
  }
  const lines = [...byTime.entries()].sort(([a], [b]) => a - b).map(([time, words]) => ({ time, text: words.join('\n'), ...(byWord.has(time) ? { words: byWord.get(time) } : {}) }));
  if (!lines.length && !plain.length) throw new LyricsError('没有找到可显示的歌词。', 'empty');
  return { lines, plainText: plain.join('\n'), synced: lines.length > 0, metadata, warnings: [...warnings] };
}

/** User offsets use the UI convention: positive delays the lyrics, negative advances them. */
export function normalizeLyricOffset(seconds: number) {
  return Number.isFinite(seconds) ? Math.min(MAX_LYRIC_OFFSET, Math.max(-MAX_LYRIC_OFFSET, Math.round(seconds * 2) / 2)) : 0;
}
export function lyricLineAt(lines: LyricLine[], time: number, delay = 0) {
  if (!Number.isFinite(time) || !lines.length) return -1;
  const clock = time - normalizeLyricOffset(delay);
  let low = 0, high = lines.length - 1, found = -1;
  while (low <= high) { const mid = (low + high) >>> 1; if (lines[mid].time <= clock) { found = mid; low = mid + 1; } else high = mid - 1; }
  return found;
}
export function lyricSeekTime(line: LyricLine, delay = 0, duration = 0) {
  return Math.max(0, Math.min(Number.isFinite(duration) && duration > 0 ? duration : MAX_TIME, line.time + normalizeLyricOffset(delay)));
}

/** A generation guard also rejects transports which finish successfully after abort. */
export class LyricsRequestSession {
  private generation = 0;
  private controller: AbortController | null = null;
  begin() { this.cancel(); const controller = new AbortController(); this.controller = controller; return { generation: this.generation, controller }; }
  isCurrent(ticket: { generation: number; controller: AbortController }) { return ticket.generation === this.generation && ticket.controller === this.controller && !ticket.controller.signal.aborted; }
  cancel() { this.controller?.abort(); this.controller = null; this.generation++; }
}

export function decodeLyricsBytes(bytes: Uint8Array) {
  if (bytes.byteLength > MAX_LYRIC_BYTES) throw new LyricsError('歌词文件超过 256 KiB。', 'invalid');
  let result: string;
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) {
    if (bytes.length % 2) throw new LyricsError('UTF-16 歌词文件不完整。', 'invalid');
    const little = bytes[0] === 0xff;
    const units: number[] = []; for (let index = 2; index < bytes.length; index += 2) units.push(little ? bytes[index] | bytes[index + 1] << 8 : bytes[index] << 8 | bytes[index + 1]);
    result = ''; for (let index = 0; index < units.length; index += 4096) result += String.fromCharCode(...units.slice(index, index + 4096));
  } else result = strFromU8(bytes).replace(/^\uFEFF/, '');
  if (result.includes('\uFFFD')) throw new LyricsError('歌词编码无法识别，请另存为 UTF-8 后重试。', 'invalid');
  parseLrc(result); return result;
}
function decodeBase64(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_LYRIC_BYTES * 1.5 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value.trim())) throw new LyricsError('平台返回的歌词编码无效。');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', chars = value.trim().replace(/=+$/, '');
  const bytes = new Uint8Array(Math.floor(chars.length * 6 / 8)); let bits = 0, count = 0, offset = 0;
  for (const char of chars) { bits = bits * 64 + alphabet.indexOf(char); count += 6; if (count >= 8) { count -= 8; bytes[offset++] = bits >> count & 255; bits &= (1 << count) - 1; } }
  return decodeLyricsBytes(bytes);
}
function decodeEntities(value: string) {
  const entities: Record<string, string> = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>', nbsp: ' ' };
  return value.replace(/&(#\d+|#x[\da-f]+|amp|apos|quot|lt|gt|nbsp);/gi, (match, entity: string) => {
    const key = entity.toLowerCase(); if (!key.startsWith('#')) return entities[key] ?? match;
    const code = Number.parseInt(key.slice(key.startsWith('#x') ? 2 : 1), key.startsWith('#x') ? 16 : 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
  });
}
function identifier(value: unknown, numeric = false) { const id = text(value, 100); return (numeric ? /^\d{1,20}$/ : /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/).test(id) ? id : ''; }
const normalName = (value: string) => value.normalize('NFKC').toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
function miguLyricURL(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048) return '';
  try { const url = new URL(value.replace(/^http:/, 'https:')); return url.protocol === 'https:' && !url.username && !url.password && !url.port && ['d.musicapp.migu.cn', 'dcdn.migu.cn', 'freetyst.nf.migu.cn'].includes(url.hostname) ? url.href : ''; } catch { return ''; }
}

const demoCues: Record<string, string[]> = {
  'demo-coast': ['海风来信 · 原创器乐试听', '让轻轻的和弦，陪你放慢呼吸。', '想象海岸线，在眼前慢慢延伸。', '听见留白，也听见此刻的自己。', '这一小段宁静，可以再听一遍。'],
  'demo-morning': ['日光落在窗边 · 原创器乐试听', '旋律像晨光，轻轻落下。', '给今天，留一点从容的节奏。', '不赶路的时候，也在向前。', '愿这份明亮，陪你继续出发。'],
  'demo-forest': ['走进一片绿 · 原创器乐试听', '先听风，再听下一颗音符。', '让思绪像叶影，慢慢舒展开。', '在音乐的空隙，歇一会儿。', '把这一点安静，带回日常。'],
  'demo-mountain': ['远山与回声 · 原创器乐试听', '一层和声，像一座远山。', '给心里的回声，多一点空间。', '旋律缓缓上行，脚步依旧从容。', '停在这里，也很好。'],
  'demo-night': ['晚安，月亮 · 原创器乐试听', '把今天的忙碌，轻轻放下。', '让低低的旋律，陪夜色流动。', '还有些心事，可以明天再说。', '晚安，愿你睡得安稳。'],
  'demo-meadow': ['风经过的地方 · 原创器乐试听', '像草叶一样，跟着节奏轻轻摇摆。', '不必追风，让音乐经过就好。', '这一刻，留给你自己。', '带着轻盈，继续今天的生活。'],
};
export function demoLyrics(track: Track): LyricsDocument | null {
  const cues = track.source === 'demo' ? demoCues[track.id] : undefined;
  if (!cues) return null;
  const raw = `[ti:${track.title}]\n[ar:拾音]\n` + cues.map((cue, index) => `[00:${String(index * 10).padStart(2, '0')}.00]${cue}`).join('\n');
  return { text: raw, parsed: parseLrc(raw), source: '原创试听字幕 · 器乐提示，非演唱歌词', origin: 'demo' };
}

/** Fixed catalogue endpoints, identified by provider metadata. No source scripts or title-only cross-provider guesses. */
export async function fetchLyrics(track: Track, options: { signal?: AbortSignal; fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Promise<LyricsDocument> {
  checkAbort(options.signal);
  const demo = demoLyrics(track); if (demo) return demo;
  if (track.source !== 'custom' || !track.platform) throw new LyricsError('这首音乐没有在线歌词信息，可导入本地 LRC。', 'unavailable');
  const info = object(track.musicInfo), platform = track.platform;
  const controller = new AbortController(), abort = () => controller.abort();
  options.signal?.addEventListener('abort', abort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, Math.min(30_000, Math.max(100, options.timeoutMs ?? 15_000)));
  const request = async (url: string, init: RequestInit = {}) => {
    checkAbort(controller.signal);
    const response = await (options.fetchImpl ?? fetch)(url, { ...init, credentials: 'omit', redirect: 'error', signal: controller.signal, headers: { Accept: 'application/json,text/plain', ...init.headers } });
    if (!response.ok) throw new LyricsError(`歌词服务暂不可用（HTTP ${response.status}），可重试或导入本地 LRC。`);
    if (Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) throw new LyricsError('平台返回的歌词数据过大。', 'invalid');
    const result = await response.text(); checkAbort(controller.signal);
    if (utf8Bytes(result) > MAX_RESPONSE_BYTES) throw new LyricsError('平台返回的歌词数据过大。', 'invalid');
    return result;
  };
  const json = async (url: string, init?: RequestInit) => { const raw = await request(url, init); try { return object(JSON.parse(raw)); } catch { throw new LyricsError('平台未返回有效歌词数据，可稍后重试。'); } };
  let lyric = '', source = '', translation: unknown;
  try {
    if (platform === 'kw') {
      const id = identifier(info.songmid, true); if (!id) throw new LyricsError('缺少酷我歌曲标识，可导入本地 LRC。');
      // Kuwo's own public web endpoint. The legacy mobile songinfoandlrc endpoint now returns 301.
      const body = await json(`https://www.kuwo.cn/openapi/v1/www/lyric/getlyric?musicId=${id}`), data = object(body.data);
      if (body.code !== 200 || !Array.isArray(data.lrclist)) throw new LyricsError('酷我暂未提供这首歌的歌词，可重试或导入本地 LRC。');
      const rows = list(data.lrclist); if (rows.length > MAX_LYRIC_LINES) throw new LyricsError('平台歌词行数超出限制。', 'invalid');
      lyric = rows.flatMap(value => { const row = object(value), time = Number(row.time), words = text(row.lineLyric, 4096), ms = Math.round(time * 1000); return Number.isFinite(time) && time >= 0 && time <= MAX_TIME ? [`[${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(3).padStart(6, '0')}]${decodeEntities(words)}`] : []; }).join('\n'); source = '酷我歌词';
    } else if (platform === 'wy') {
      const id = identifier(info.songmid, true); if (!id) throw new LyricsError('缺少网易云歌曲标识，可导入本地 LRC。');
      const body = await json(`https://music.163.com/api/song/lyric?id=${id}&lv=-1&tv=-1`);
      if (body.code !== 200) throw new LyricsError('网易云暂未提供这首歌的歌词，可重试或导入本地 LRC。');
      lyric = typeof object(body.lrc).lyric === 'string' ? object(body.lrc).lyric as string : ''; source = '网易云歌词';
      translation = object(body.tlyric).lyric;
    } else if (platform === 'tx') {
      const id = identifier(info.songmid); if (!id) throw new LyricsError('缺少 QQ 歌曲标识，可导入本地 LRC。');
      const body = await json(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${id}&g_tk=5381&loginUin=0&hostUin=0&format=json&inCharset=utf8&outCharset=utf-8&platform=yqq`, { headers: { Referer: 'https://y.qq.com/portal/player.html' } });
      if (body.code !== 0) throw new LyricsError('QQ 暂未提供这首歌的歌词，可重试或导入本地 LRC。');
      lyric = decodeEntities(decodeBase64(body.lyric)); source = 'QQ 音乐歌词';
      if (body.trans) { try { translation = decodeEntities(decodeBase64(body.trans)); } catch { /* Optional translation. */ } }
    } else if (platform === 'kg') {
      const hash = text(info.hash); if (!/^[a-f\d]{32}$/i.test(hash)) throw new LyricsError('缺少酷狗歌曲 hash，可导入本地 LRC。');
      const body = await json(`https://krcs.kugou.com/search?ver=1&man=yes&client=pc&keyword=${encodeURIComponent(track.title)}&hash=${hash}&timelength=${Math.round(track.duration)}&lrctxt=1`);
      const candidate = list(body.candidates).slice(0, 100).map(object).find(row => normalName(text(row.song)) === normalName(track.title) && normalName(text(row.singer)) === normalName(track.artist) && (!track.duration || Math.abs(Number(row.duration) / 1000 - track.duration) <= 5));
      const id = identifier(candidate?.id, true), accessKey = identifier(candidate?.accesskey);
      if (!candidate || !id || !accessKey) throw new LyricsError('酷狗未找到歌名、歌手和时长匹配的歌词，可导入本地 LRC。');
      const downloaded = await json(`https://krcs.kugou.com/download?ver=1&client=pc&id=${id}&accesskey=${accessKey}&fmt=lrc&charset=utf8`);
      if (downloaded.fmt !== 'lrc') throw new LyricsError('酷狗未提供可读取的 LRC 歌词，可导入本地文件。');
      lyric = decodeEntities(decodeBase64(downloaded.content)); source = '酷狗歌词';
    } else {
      let url = miguLyricURL(info.lrcUrl);
      if (!url) {
        const id = identifier(info.copyrightId); if (!id) throw new LyricsError('缺少咪咕歌词地址和版权标识，可导入本地 LRC。');
        const body = await json('https://c.musicapp.migu.cn/MIGUM2.0/v1.0/content/resourceinfo.do?resourceType=2', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `resourceId=${encodeURIComponent(id)}` });
        if (body.code === '000000') url = miguLyricURL(object(list(body.resource)[0]).lrcUrl);
      }
      if (!url) throw new LyricsError('咪咕未提供可读取的官方 LRC 地址，可导入本地歌词。');
      lyric = await request(url); source = '咪咕歌词';
    }
    checkAbort(controller.signal);
    if (!lyric.trim() || /^(?:暂无歌词|没有歌词|纯音乐，请欣赏|no lyrics)/i.test(lyric.trim())) throw new LyricsError('这首歌暂无可用歌词，可导入本地 LRC。', 'empty');
    const parsed = parseLrc(lyric);
    // Append only exact simultaneous cues. A translation must never move
    // the original timeline, change its metadata, or break the cached LRC.
    if (parsed.synced && typeof translation === 'string' && translation.trim()) {
      try {
        const validTimes = new Set(parsed.lines.map(line => Math.round(line.time * 1000)));
        const extra = parseLrc(translation).lines.flatMap(line => {
          const ms = Math.round(line.time * 1000);
          if (!validTimes.has(ms) || !line.text || ms + parsed.metadata.offsetMs < 0) return [];
          const stamp = ms + parsed.metadata.offsetMs;
          const tag = '[' + Math.floor(stamp / 60000) + ':' + (stamp % 60000 / 1000).toFixed(3).padStart(6, '0') + ']';
          return line.text.split('\n').filter(part => !part.includes('[')).map(part => tag + part);
        });
        if (extra.length) {
          const merged = lyric + '\n' + extra.join('\n');
          return { text: merged, parsed: parseLrc(merged), source, origin: 'platform' };
        }
      } catch { /* Malformed or oversized translation, keep the original. */ }
    }
    return { text: lyric, parsed, source, origin: 'platform' };
  } catch (error) {
    if (options.signal?.aborted) throw cancelled();
    if (timedOut) throw new LyricsError('歌词获取超时，可重试或导入本地 LRC。', 'timeout');
    if (error instanceof LyricsError) throw error;
    throw new LyricsError('无法连接歌词服务，请检查网络后重试；播放不受影响。', 'network');
  } finally { clearTimeout(timer); options.signal?.removeEventListener('abort', abort); }
}
