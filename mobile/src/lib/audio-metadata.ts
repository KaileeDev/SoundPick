/**
 * Bounded, dependency-free readers for device-imported audio metadata.
 * Specs: id3.org/id3v2-00, id3v2.3.0, id3v2.4.0-{structure,frames};
 * RFC 9639 (FLAC), RFC 7845 (Opus), xiph.org/vorbis/doc/Vorbis_I_spec.html;
 * Apple QuickTime media_header_atom / metadata_item_list_atom; Microsoft RIFF.
 * This reads headers/tags, not audio samples, and does not certify decodability.
 */
export type AudioMetadata = {
  title?: string; artist?: string; album?: string; duration?: number; format?: string;
  artwork?: { mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; data: Uint8Array };
  warnings: string[];
};
const MAX_SCAN = 8 * 1024 * 1024;
const MAX_ART = 2 * 1024 * 1024;
const MAX_TEXT = 8192;
const MAX_ITEMS = 4096;
const TWO32 = 4294967296;
type TagKey = 'title' | 'artist' | 'album';
type Context = { out: AudioMetadata; warn: (message: string) => void; tag: (key: TagKey, value: string, rank?: number, append?: boolean) => void; duration: (seconds: number, rank: number) => void; picture: (bytes: Uint8Array, type?: number) => void };
const fits = (offset: number, size: number, end: number) => Number.isSafeInteger(offset) && Number.isSafeInteger(size) && offset >= 0 && size >= 0 && offset <= end && size <= end - offset;
function ascii(b: Uint8Array, offset: number, length: number) { let result = ''; for (let i = 0; i < length && offset + i < b.length; i++) result += String.fromCharCode(b[offset + i]); return result; }
const be16 = (b: Uint8Array, p: number) => b[p] * 256 + b[p + 1];
const le16 = (b: Uint8Array, p: number) => b[p] + b[p + 1] * 256;
const be24 = (b: Uint8Array, p: number) => b[p] * 65536 + b[p + 1] * 256 + b[p + 2];
const be32 = (b: Uint8Array, p: number) => b[p] * 16777216 + b[p + 1] * 65536 + b[p + 2] * 256 + b[p + 3];
const le32 = (b: Uint8Array, p: number) => b[p] + b[p + 1] * 256 + b[p + 2] * 65536 + b[p + 3] * 16777216;
function uint64(b: Uint8Array, p: number, little: boolean): number | undefined {
  if (!fits(p, 8, b.length)) return;
  const lo = little ? le32(b, p) : be32(b, p + 4), hi = little ? le32(b, p + 4) : be32(b, p);
  const result = hi * TWO32 + lo; return Number.isSafeInteger(result) ? result : undefined;
}
function sync32(b: Uint8Array, p: number) { return fits(p, 4, b.length) && !((b[p] | b[p + 1] | b[p + 2] | b[p + 3]) & 128) ? b[p] * 2097152 + b[p + 1] * 16384 + b[p + 2] * 128 + b[p + 3] : undefined; }
function clean(value: string) { const result = value.replace(/[\u0000]+/g, ' / ').replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '').replace(/\s+/g, ' ').replace(/(?:\s*\/\s*)+$/g, '').trim().slice(0, 512); return /[\ud800-\udbff]$/.test(result) ? result.slice(0, -1) : result; }
function latin(b: Uint8Array) { return ascii(b, 0, Math.min(b.length, MAX_TEXT)); }
function utf8(b: Uint8Array): string {
  let result = ''; const end = Math.min(b.length, MAX_TEXT);
  for (let p = 0; p < end && result.length < 1024;) {
    const first = b[p++]; if (first < 128) { result += String.fromCharCode(first); continue; }
    const count = first >= 0xc2 && first <= 0xdf ? 1 : first >= 0xe0 && first <= 0xef ? 2 : first >= 0xf0 && first <= 0xf4 ? 3 : 0;
    if (!count || p + count > end) { result += '\ufffd'; continue; }
    let code = first & (1 << (6 - count)) - 1, valid = true;
    for (let i = 0; i < count; i++) { const next = b[p + i]; if ((next & 0xc0) !== 0x80) { valid = false; break; } code = code * 64 + (next & 63); }
    if (!valid || code < (count === 1 ? 128 : count === 2 ? 2048 : 65536) || code > 0x10ffff || code >= 0xd800 && code <= 0xdfff) { result += '\ufffd'; continue; }
    p += count; result += String.fromCodePoint(code);
  }
  return result.replace(/^\uFEFF/, '');
}
function utf16(b: Uint8Array, little: boolean) {
  let p = 0, result = '';
  if (b[0] === 0xff && b[1] === 0xfe) { little = true; p = 2; } else if (b[0] === 0xfe && b[1] === 0xff) { little = false; p = 2; }
  for (; p + 1 < Math.min(b.length, MAX_TEXT) && result.length < 1024; p += 2) {
    const unit = little ? le16(b, p) : be16(b, p);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = p + 3 < b.length ? little ? le16(b, p + 2) : be16(b, p + 2) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) { result += String.fromCharCode(unit, next); p += 2; } else result += '\ufffd';
    } else result += unit >= 0xdc00 && unit <= 0xdfff ? '\ufffd' : String.fromCharCode(unit);
  }
  return result;
}
function decodeText(b: Uint8Array, encoding = 3) {
  const input = b.subarray(0, MAX_TEXT);
  if (encoding === 0) return clean(latin(input));
  if (encoding === 1) return clean(utf16(input, !(input[0] === 0 && input[1] !== 0)));
  if (encoding === 2) return clean(utf16(input, false));
  return clean(utf8(input));
}
function infoText(b: Uint8Array) {
  if (b[0] === 255 && b[1] === 254 || b[0] === 254 && b[1] === 255) return decodeText(b, 1);
  const value = utf8(b); return clean(value.includes('\ufffd') ? latin(b) : value);
}
function imageType(b: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | undefined {
  const dimensions = (width: number, height: number) => width > 0 && height > 0 && width <= 16384 && height <= 16384 && width * height <= 40_000_000;
  if (b.length >= 33 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, i) => b[i] === value) && be32(b, 8) === 13 && ascii(b, 12, 4) === 'IHDR' && dimensions(be32(b, 16), be32(b, 20))) return 'image/png';
  if (b.length >= 4 && b[0] === 255 && b[1] === 216 && b[2] === 255 && b[b.length - 2] === 255 && b[b.length - 1] === 217) {
    let p = 2, count = 0;
    while (p + 4 < Math.min(b.length, 65536) && count++ < 1024) {
      if (b[p++] !== 255) break;
      while (p < Math.min(b.length, 65536) && b[p] === 255) p++;
      const marker = b[p++]; if (marker === 217 || marker === 218) break;
      if (marker === 216 || marker >= 208 && marker <= 215) continue;
      const size = be16(b, p); if (size < 2 || !fits(p, size, b.length)) break;
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker) && size >= 8 && dimensions(be16(b, p + 5), be16(b, p + 3))) return 'image/jpeg';
      p += size;
    }
  }
  if (b.length >= 25 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP' && le32(b, 4) + 8 <= b.length) {
    const kind = ascii(b, 12, 4);
    if (kind === 'VP8X' && b.length >= 30 && dimensions(1 + b[24] + b[25] * 256 + b[26] * 65536, 1 + b[27] + b[28] * 256 + b[29] * 65536)) return 'image/webp';
    if (kind === 'VP8L' && b[20] === 47 && dimensions(1 + ((b[21] | b[22] << 8) & 16383), 1 + ((b[22] >> 6 | b[23] << 2 | b[24] << 10) & 16383))) return 'image/webp';
    if (kind === 'VP8 ' && b.length >= 30 && b[23] === 157 && b[24] === 1 && b[25] === 42 && dimensions(le16(b, 26) & 16383, le16(b, 28) & 16383)) return 'image/webp';
  }
  return;
}
function makeContext(): Context {
  const out: AudioMetadata = { warnings: [] }, ranks: Partial<Record<TagKey, number>> = {}; let durationRank = -1, coverRank = -1;
  const warn = (message: string) => { if (out.warnings.length < 24 && !out.warnings.includes(message)) out.warnings.push(message); };
  return {
    out, warn,
    tag: (key, value, rank = 3, append = false) => { value = clean(value); if (!value) return; const previous = ranks[key] ?? -1; if (rank < previous) return; if (rank === previous && out[key]) { if (append && !out[key]!.split(' / ').includes(value)) out[key] = clean(`${out[key]} / ${value}`); return; } ranks[key] = rank; out[key] = value; },
    duration: (seconds, rank) => { if (!Number.isFinite(seconds) || seconds < 0 || seconds > Number.MAX_SAFE_INTEGER) { warn('音频时长字段无效，已忽略。'); return; } if (rank > durationRank) { out.duration = seconds; durationRank = rank; } },
    picture: (data, type = 0) => { const rank = type === 3 ? 2 : 1; if (coverRank >= rank) return; if (data.length > MAX_ART) { warn('内嵌封面超过 2 MiB，已跳过。'); return; } const mimeType = imageType(data); if (!mimeType) { warn('内嵌封面格式或尺寸无法识别，已跳过。'); return; } out.artwork = { mimeType, data: data.slice() }; coverRank = rank; },
  };
}
function terminator(b: Uint8Array, p: number, encoding: number, end = b.length) {
  const width = encoding === 1 || encoding === 2 ? 2 : 1, stop = Math.min(end, p + MAX_TEXT);
  for (let i = p; i + width <= stop; i += width) if (b[i] === 0 && (width === 1 || b[i + 1] === 0)) return i;
  return -1;
}
function deunsync(b: Uint8Array) { const out = new Uint8Array(b.length); let n = 0; for (let i = 0; i < b.length; i++) { out[n++] = b[i]; if (b[i] === 255 && b[i + 1] === 0) i++; } return out.subarray(0, n); }
function id3Picture(data: Uint8Array, version: number, c: Context) {
  if (data.length < 6) return;
  const enc = data[0]; if (enc > 3) return;
  let p = 1;
  if (version === 2) p += 3;
  else { const end = terminator(data, p, 0); if (end < 0) { c.warn('ID3 图片描述不完整。'); return; } p = end + 1; }
  if (!fits(p, 1, data.length)) return;
  const type = data[p++], end = terminator(data, p, enc);
  if (end < 0) { c.warn('ID3 图片描述不完整。'); return; }
  p = end + (enc === 1 || enc === 2 ? 2 : 1); c.picture(data.subarray(p), type);
}
/** Returns the physical tag end, even when the bounded tag reader skips its body. */
function id3(b: Uint8Array, offset: number, end: number, c: Context): number {
  if (!fits(offset, 10, end) || ascii(b, offset, 3) !== 'ID3') return offset;
  const version = b[offset + 3], flags = b[offset + 5], size = sync32(b, offset + 6);
  if (size === undefined || !fits(offset + 10, size, end)) { c.warn('ID3 标签长度无效或文件不完整。'); return offset; }
  const physicalEnd = offset + 10 + size + (version === 4 && flags & 16 ? 10 : 0);
  if (size > MAX_SCAN) { c.warn('ID3 标签超过 8 MiB，只读取后续音频信息。'); return Math.min(physicalEnd, end); }
  if (![2, 3, 4].includes(version) || version === 2 && flags & 64) { c.warn('这个 ID3 版本或压缩标签暂不支持。'); return Math.min(physicalEnd, end); }
  let body = b.subarray(offset + 10, offset + 10 + size);
  if (version !== 4 && flags & 128) body = deunsync(body);
  let p = 0;
  if (version >= 3 && flags & 64) {
    if (body.length < 4) return Math.min(physicalEnd, end);
    const ext = version === 4 ? sync32(body, 0) : be32(body, 0) + 4;
    if (ext === undefined || ext < (version === 4 ? 6 : 10) || ext > body.length) { c.warn('ID3 扩展头无效。'); return Math.min(physicalEnd, end); } p = ext;
  }
  const header = version === 2 ? 6 : 10;
  const tags: Record<string, TagKey> = { TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TALB: 'album', TAL: 'album' };
  let count = 0;
  while (fits(p, header, body.length) && count++ < MAX_ITEMS) {
    const name = ascii(body, p, version === 2 ? 3 : 4); if (!body[p]) break;
    if (!/^[A-Z0-9]{3,4}$/.test(name)) { c.warn('ID3 帧标识无效，已停止读取该标签。'); break; }
    const length = version === 2 ? be24(body, p + 3) : version === 4 ? sync32(body, p + 4) : be32(body, p + 4);
    if (length === undefined || !fits(p + header, length, body.length)) { c.warn('ID3 帧长度无效，已保留可读取的标签。'); break; }
    const format = version >= 3 ? body[p + 9] : 0;
    let data = body.subarray(p + header, p + header + length); p += header + length;
    if (version === 3 && format & 192 || version === 4 && format & 12) { c.warn('加密或压缩的 ID3 帧已跳过。'); continue; }
    if (version === 4 && (format & 2 || flags & 128)) data = deunsync(data);
    if (version === 3 && format & 32 || version === 4 && format & 64) { if (!data.length) { c.warn('ID3 分组字段不完整。'); continue; } data = data.subarray(1); }
    if (version === 4 && format & 1) { if (sync32(data, 0) === undefined) { c.warn('ID3 数据长度字段无效。'); continue; } data = data.subarray(4); }
    if (tags[name] && data.length && data[0] <= 3) c.tag(tags[name], decodeText(data.subarray(1), data[0]));
    else if ((name === 'TLEN' || name === 'TLE') && data.length) { const value = decodeText(data.subarray(1), data[0]); if (/^\d+(?:\.\d+)?$/.test(value)) c.duration(Number(value) / 1000, 1); }
    else if (name === 'APIC' || name === 'PIC') id3Picture(data, version, c);
  }
  if (count >= MAX_ITEMS) c.warn('ID3 帧数过多，已停止扫描。');
  return Math.min(physicalEnd, end);
}
function id3v1(b: Uint8Array, c: Context) {
  const p = b.length - 128; if (p < 0 || ascii(b, p, 3) !== 'TAG') return false;
  c.tag('title', decodeText(b.subarray(p + 3, p + 33), 0), 1); c.tag('artist', decodeText(b.subarray(p + 33, p + 63), 0), 1); c.tag('album', decodeText(b.subarray(p + 63, p + 93), 0), 1); return true;
}
type MpegFrame = { length: number; samples: number; rate: number; version: number; layer: number; mono: boolean; crc: boolean };
function mpegFrame(b: Uint8Array, p: number, end: number): MpegFrame | undefined {
  if (!fits(p, 4, end) || b[p] !== 255 || (b[p + 1] & 224) !== 224) return;
  const version = b[p + 1] >> 3 & 3, layer = b[p + 1] >> 1 & 3, bitrateIndex = b[p + 2] >> 4, rateIndex = b[p + 2] >> 2 & 3;
  if (version === 1 || layer === 0 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return;
  const tables = version === 3 ? layer === 3 ? [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448] : layer === 2 ? [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384] : [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320] : layer === 3 ? [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256] : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  const rate = [44100, 48000, 32000][rateIndex] / (version === 3 ? 1 : version === 2 ? 2 : 4), bitrate = tables[bitrateIndex] * 1000, padding = b[p + 2] >> 1 & 1;
  const length = layer === 3 ? (Math.floor(12 * bitrate / rate) + padding) * 4 : Math.floor((layer === 1 && version !== 3 ? 72 : 144) * bitrate / rate) + padding;
  return { length, rate, samples: layer === 3 ? 384 : layer === 1 && version !== 3 ? 576 : 1152, version, layer, mono: (b[p + 3] >> 6) === 3, crc: !(b[p + 1] & 1) };
}
function mp3(b: Uint8Array, start: number, end: number, c: Context) {
  if (end >= 32 && ascii(b, end - 32, 8) === 'APETAGEX') { const size = le32(b, end - 20); if (size >= 32 && size <= end - start) end -= size; }
  const limit = Math.min(end - 4, start + 1024 * 1024); let p = start, frame: MpegFrame | undefined;
  for (; p <= limit; p++) { const candidate = mpegFrame(b, p, end); if (candidate && fits(p, candidate.length, end) && (p + candidate.length === end || !!mpegFrame(b, p + candidate.length, end))) { frame = candidate; break; } }
  if (!frame) return;
  c.out.format = frame.layer === 1 ? 'MP3' : 'MPEG Audio';
  const side = frame.version === 3 ? frame.mono ? 17 : 32 : frame.mono ? 9 : 17;
  const xing = p + 4 + (frame.crc ? 2 : 0) + side;
  if (fits(xing, 12, Math.min(end, p + frame.length)) && ['Xing', 'Info'].includes(ascii(b, xing, 4)) && be32(b, xing + 4) & 1) { const frames = be32(b, xing + 8); if (frames) { c.duration(frames * frame.samples / frame.rate, 5); return; } }
  const vbri = p + 36;
  if (fits(vbri, 18, Math.min(end, p + frame.length)) && ascii(b, vbri, 4) === 'VBRI' && be32(b, vbri + 14)) { c.duration(be32(b, vbri + 14) * frame.samples / frame.rate, 5); return; }
  const first = p; let seconds = 0, count = 0;
  while (p - first < MAX_SCAN && count++ < 20_000) {
    const next = mpegFrame(b, p, end); if (!next || !fits(p, next.length, end) || next.rate !== frame.rate || next.layer !== frame.layer) break;
    seconds += next.samples / next.rate; p += next.length;
  }
  if (p === end) c.duration(seconds, 4);
  else if (p > first) { c.duration(seconds * (end - first) / (p - first), 2); c.warn('MP3 时长根据已扫描的音频帧估算。'); }
}
function base64(b: Uint8Array, p: number, n: number): Uint8Array | undefined {
  if (!fits(p, n, b.length) || n > Math.ceil((MAX_ART + MAX_TEXT) * 4 / 3) + 8) return;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', out = new Uint8Array(Math.floor(n * 3 / 4)); let at = 0, bits = 0, count = 0, padded = false;
  for (let i = p; i < p + n; i++) {
    const char = b[i]; if (char === 32 || char === 9 || char === 10 || char === 13) continue; if (char === 61) { padded = true; continue; }
    if (padded) return;
    const value = alphabet.indexOf(String.fromCharCode(char)); if (value < 0) return;
    bits = bits * 64 + value; count += 6; if (count >= 8) { count -= 8; out[at++] = bits >> count & 255; bits &= (1 << count) - 1; }
  }
  if (count === 6) return; return out.subarray(0, at);
}
function flacPicture(b: Uint8Array, start: number, end: number, c: Context) {
  let p = start; if (!fits(p, 8, end)) return;
  const type = be32(b, p), mimeLength = be32(b, p + 4); p += 8;
  if (mimeLength > MAX_TEXT || !fits(p, mimeLength + 4, end)) { c.warn('FLAC 封面描述长度无效。'); return; } p += mimeLength;
  const description = be32(b, p); p += 4;
  if (description > MAX_TEXT || !fits(p, description + 20, end)) { c.warn('FLAC 封面描述长度无效。'); return; } p += description + 16;
  const length = be32(b, p); p += 4;
  if (!fits(p, length, end)) { c.warn('FLAC 内嵌封面不完整。'); return; } c.picture(b.subarray(p, p + length), type);
}
function comments(b: Uint8Array, start: number, end: number, c: Context) {
  let p = start; if (!fits(p, 4, end)) return;
  const vendor = le32(b, p); p += 4;
  if (!fits(p, vendor + 4, end)) { c.warn('Vorbis 标签头不完整。'); return; } p += vendor;
  const count = le32(b, p); p += 4;
  for (let i = 0; i < Math.min(count, MAX_ITEMS); i++) {
    if (!fits(p, 4, end)) { c.warn('Vorbis 标签不完整。'); break; }
    const length = le32(b, p); p += 4;
    if (!fits(p, length, end)) { c.warn('Vorbis 标签长度无效。'); break; }
    let equal = p; while (equal < Math.min(p + length, p + 80) && b[equal] !== 61) equal++;
    const key = ascii(b, p, equal - p).toUpperCase(), value = equal + 1;
    if (equal < p + length && b[equal] === 61) {
      const field = key === 'TITLE' ? 'title' : key === 'ARTIST' ? 'artist' : key === 'ALBUM' ? 'album' : undefined;
      if (field) c.tag(field, decodeText(b.subarray(value, p + length)), 4, field === 'artist');
      else if (key === 'METADATA_BLOCK_PICTURE' || key === 'COVERART') {
        const picture = base64(b, value, p + length - value);
        if (picture) { if (key === 'COVERART') c.picture(picture); else flacPicture(picture, 0, picture.length, c); } else c.warn('Vorbis 内嵌封面无效或超过容量。');
      }
    }
    p += length;
  }
  if (count > MAX_ITEMS) c.warn('Vorbis 标签过多，已停止读取。');
}
function flac(b: Uint8Array, start: number, c: Context) {
  c.out.format = 'FLAC'; let p = start + 4, count = 0;
  while (fits(p, 4, b.length) && p - start <= MAX_SCAN && count++ < 256) {
    const last = !!(b[p] & 128), type = b[p] & 127, size = be24(b, p + 1); p += 4;
    if (!fits(p, size, b.length)) { c.warn('FLAC 元数据块不完整。'); break; }
    if (p + size - start > MAX_SCAN) { c.warn('FLAC 元数据超过 8 MiB，已停止扫描。'); break; }
    if (type === 0 && size >= 34) { const rate = b[p + 10] * 4096 + b[p + 11] * 16 + (b[p + 12] >> 4), samples = (b[p + 13] & 15) * TWO32 + be32(b, p + 14); if (rate > 0 && samples > 0) c.duration(samples / rate, 5); else c.warn('FLAC 未声明有效的总采样数，无法从元数据获得时长。'); }
    else if (type === 4) comments(b, p, p + size, c);
    else if (type === 6) flacPicture(b, p, p + size, c);
    p += size; if (last) return;
  }
  if (count >= 256) c.warn('FLAC 元数据块过多，已停止读取。');
}
function wav(b: Uint8Array, c: Context) {
  c.out.format = 'WAV'; const big = ascii(b, 0, 4) === 'RIFX', u32 = big ? be32 : le32, u16 = big ? be16 : le16;
  const rf64 = ascii(b, 0, 4) === 'RF64'; let end = rf64 ? b.length : Math.min(b.length, u32(b, 4) + 8), p = 12, count = 0, dataSize = 0, rate = 0, block = 0, byteRate = 0, codec = 0, samples = 0, largeData: number | undefined, metadataBytes = 0;
  if (!rf64 && u32(b, 4) + 8 > b.length) c.warn('WAV 文件不完整，时长按现有数据读取。');
  while (fits(p, 8, end) && count++ < MAX_ITEMS) {
    const name = ascii(b, p, 4); let size = u32(b, p + 4); p += 8;
    if (rf64 && name === 'ds64' && size >= 28 && fits(p, size, end)) { largeData = uint64(b, p + 8, true); const declared = uint64(b, p, true); if (declared !== undefined) end = Math.min(b.length, declared + 8); }
    if (size === 0xffffffff && name === 'data' && largeData !== undefined) size = largeData;
    const available = Math.min(size, end - p);
    if (name === 'fmt ' && available >= 16) { codec = u16(b, p); if (codec === 65534 && available >= 40) codec = u16(b, p + 24); rate = u32(b, p + 4); byteRate = u32(b, p + 8); block = u16(b, p + 12); }
    else if (name === 'fact' && available >= 4) samples = u32(b, p);
    else if (name === 'data') dataSize += available;
    else if (name === 'LIST' && available >= 4 && ascii(b, p, 4) === 'INFO' && (metadataBytes += available) <= MAX_SCAN) {
      let at = p + 4;
      while (fits(at, 8, p + available) && count++ < MAX_ITEMS) {
        const key = ascii(b, at, 4), length = u32(b, at + 4), value = at + 8;
        if (!fits(value, length, p + available)) { c.warn('WAV INFO 标签不完整。'); break; }
        const field = key === 'INAM' ? 'title' : key === 'IART' ? 'artist' : key === 'IPRD' ? 'album' : undefined;
        if (field) c.tag(field, infoText(b.subarray(value, value + length)), 2);
        at = value + length + (length & 1);
      }
    } else if ((name === 'id3 ' || name === 'ID3 ') && (metadataBytes += available) <= MAX_SCAN) id3(b, p, p + available, c);
    if (metadataBytes > MAX_SCAN) c.warn('WAV 元数据超过 8 MiB，部分标签已跳过。');
    if (!fits(p, size, end)) { c.warn('WAV 数据块长度超出文件，已停止扫描。'); break; }
    p += size + (size & 1);
  }
  if (count >= MAX_ITEMS) c.warn('WAV 数据块过多，已停止扫描。');
  if (rate && block && (codec === 1 || codec === 3)) c.duration(Math.floor(dataSize / block) / rate, 5);
  else if (rate && samples) c.duration(samples / rate, 5);
  else if (byteRate && dataSize) { c.duration(dataSize / byteRate, 2); c.warn('压缩 WAV 时长按平均码率估算。'); }
}
type Atom = { name: string; data: number; end: number };
function atom(b: Uint8Array, p: number, end: number): Atom | undefined {
  if (!fits(p, 8, end)) return;
  let size: number | undefined = be32(b, p), header = 8;
  if (size === 1) { size = uint64(b, p + 8, false); header = 16; } else if (!size) size = end - p;
  if (size === undefined || size < header || !fits(p, size, end)) return;
  return { name: ascii(b, p + 4, 4), data: p + header, end: p + size };
}
function mp4(b: Uint8Array, c: Context) {
  c.out.format = 'MP4'; let count = 0, bytes = 0;
  const media: { seconds?: number; kind?: string }[] = [];
  const timing = (a: Atom) => {
    const version = b[a.data], offset = version === 1 ? 20 : version === 0 ? 12 : -1;
    if (offset < 0 || !fits(a.data + offset, version === 1 ? 12 : 8, a.end)) return;
    const rate = be32(b, a.data + offset), ticks = version === 1 ? uint64(b, a.data + offset + 4, false) : be32(b, a.data + offset + 4);
    if (rate > 0 && ticks !== undefined && (version === 1 || ticks !== 0xffffffff)) return ticks / rate;
    return;
  };
  const item = (a: Atom) => {
    const field = a.name === '©nam' ? 'title' : a.name === '©ART' ? 'artist' : a.name === '©alb' ? 'album' : undefined;
    if (!field && a.name !== 'covr' && a.name !== 'aART') return;
    for (let p = a.data; p < a.end && count++ < MAX_ITEMS;) {
      const data = atom(b, p, a.end); if (!data) { c.warn('MP4 标签数据块无效。'); break; } p = data.end;
      if (data.name !== 'data' || !fits(data.data, 8, data.end)) continue;
      const type = be32(b, data.data) & 0xffffff, value = b.subarray(data.data + 8, data.end);
      if (a.name === 'covr') c.picture(value, 3);
      else if (type === 1 || type === 2 || type === 0) c.tag(field ?? 'artist', decodeText(value, type === 2 ? 2 : 3), a.name === 'aART' ? 2 : 4);
    }
  };
  const walk = (start: number, end: number, depth: number, track?: { seconds?: number; kind?: string }, parent?: string) => {
    if (depth > 10) { c.warn('MP4 容器嵌套过深，已停止读取。'); return; }
    for (let p = start; p < end && count++ < MAX_ITEMS;) {
      const a = atom(b, p, end); if (!a) { c.warn('MP4 数据块长度无效或文件不完整。'); break; } p = a.end;
      if (a.name === 'mdat' || a.name === 'free' || a.name === 'skip') continue;
      if (a.name === 'ftyp' && fits(a.data, 4, a.end)) { if (['M4A ', 'M4B '].includes(ascii(b, a.data, 4))) c.out.format = 'M4A'; }
      else if (a.name === 'trak') { const info: { seconds?: number; kind?: string } = {}; walk(a.data, a.end, depth + 1, info, 'trak'); media.push(info); }
      else if (a.name === 'mdhd' && track && parent === 'mdia') track.seconds = timing(a);
      else if (a.name === 'mvhd') { const seconds = timing(a); if (seconds !== undefined) c.duration(seconds, 1); }
      else if (a.name === 'hdlr' && track && parent === 'mdia' && fits(a.data + 8, 4, a.end)) track.kind = ascii(b, a.data + 8, 4);
      else if (a.name === 'ilst') { for (let at = a.data; at < a.end && count++ < MAX_ITEMS;) { const child = atom(b, at, a.end); if (!child) { c.warn('MP4 ilst 标签不完整。'); break; } item(child); at = child.end; } }
      else if (['moov', 'mdia', 'udta', 'meta'].includes(a.name)) {
        const offset = a.name === 'meta' ? 4 : 0; bytes += a.name === 'meta' ? a.end - a.data : 0;
        if (bytes > MAX_SCAN) { c.warn('MP4 标签超过 8 MiB，已停止读取。'); continue; }
        if (fits(a.data, offset, a.end)) walk(a.data + offset, a.end, depth + 1, track, a.name);
      }
    }
  };
  walk(0, b.length, 0);
  const audio = media.filter(t => t.kind === 'soun' && t.seconds !== undefined), candidates = audio.length ? audio : media.filter(t => !t.kind && t.seconds !== undefined);
  if (candidates.length) c.duration(Math.max(...candidates.map(t => t.seconds!)), 5);
  if (count >= MAX_ITEMS) c.warn('MP4 数据块过多，已停止扫描。');
}
type OggStream = { serial: number; start: number; end: number; kind?: 'vorbis' | 'opus'; rate: number; preSkip: number; granule?: number; packets: number; chunks: Uint8Array[]; size: number; overflow: boolean };
function ogg(b: Uint8Array, c: Context) {
  c.out.format = 'Ogg'; const streams = new Map<number, OggStream>(); let pages = 0, prefixEnd = 0, unknownTail = false;
  const packet = (s: OggStream, data: Uint8Array) => {
    if (data.length >= 19 && ascii(data, 0, 8) === 'OpusHead' && data[8] <= 15) { s.kind = 'opus'; s.rate = 48000; s.preSkip = le16(data, 10); c.out.format = 'Opus'; }
    else if (data.length >= 30 && data[0] === 1 && ascii(data, 1, 6) === 'vorbis') { s.kind = 'vorbis'; s.rate = le32(data, 12); c.out.format = 'Ogg Vorbis'; }
    else if (s.kind === 'opus' && ascii(data, 0, 8) === 'OpusTags') comments(data, 8, data.length, c);
    else if (s.kind === 'vorbis' && data[0] === 3 && ascii(data, 1, 6) === 'vorbis') comments(data, 7, data.length, c);
  };
  const page = (p: number, tail: boolean): number | undefined => {
    if (!fits(p, 27, b.length) || ascii(b, p, 4) !== 'OggS' || b[p + 4] !== 0) return;
    const segments = b[p + 26]; if (!fits(p + 27, segments, b.length)) return;
    let size = 0; for (let i = 0; i < segments; i++) size += b[p + 27 + i];
    const body = p + 27 + segments, end = body + size; if (!fits(body, size, b.length)) return;
    if (++pages > MAX_ITEMS * 2) return;
    const serial = le32(b, p + 14), flags = b[p + 5]; let s = streams.get(serial);
    if (!s) { if (streams.size >= 16) { c.warn('Ogg 音轨数量过多，已停止读取新音轨。'); return end; } if (tail && !(flags & 2)) { unknownTail = true; return end; } s = { serial, start: p, end, rate: 0, preSkip: 0, packets: 0, chunks: [], size: 0, overflow: !!(flags & 1) }; streams.set(serial, s); }
    if (!(flags & 1)) {
      if (s.size) c.warn('Ogg 跨页包不完整，已跳过缺失部分。');
      s.chunks = []; s.size = 0; s.overflow = false;
    }
    let at = body;
    for (let i = 0; i < segments; i++) {
      const length = b[p + 27 + i];
      if (s.packets < 3 && !s.overflow) { if (s.size + length > 4 * 1024 * 1024) { s.overflow = true; s.chunks = []; c.warn('Ogg 标签包超过 4 MiB，已跳过。'); } else { s.chunks.push(b.subarray(at, at + length)); s.size += length; } }
      at += length;
      if (length < 255) {
        if (s.packets < 3 && !s.overflow) { const data = new Uint8Array(s.size); let pos = 0; for (const chunk of s.chunks) { data.set(chunk, pos); pos += chunk.length; } packet(s, data); }
        s.packets++; s.chunks = []; s.size = 0; s.overflow = false;
      }
    }
    s.end = end;
    const granule = uint64(b, p + 6, true); if (granule !== undefined && (!s.granule || granule >= s.granule)) s.granule = granule;
    return end;
  };
  let p = 0;
  while (p < Math.min(b.length, MAX_SCAN) && pages < MAX_ITEMS) { const end = page(p, false); if (end === undefined) { c.warn('Ogg 页面不完整或长度无效。'); break; } p = end; }
  prefixEnd = p;
  if (p < b.length) {
    c.warn('Ogg 使用有界首尾页面读取时长。');
    p = Math.max(prefixEnd, b.length - 1024 * 1024);
    if (p > prefixEnd) for (const s of streams.values()) { s.chunks = []; s.size = 0; s.overflow = true; }
    while (p < b.length && pages < MAX_ITEMS * 2) { if (ascii(b, p, 4) !== 'OggS') { p++; continue; } const end = page(p, true); p = end ?? p + 1; }
  }
  const audio = [...streams.values()].filter(s => s.kind && s.rate > 0 && s.granule !== undefined).sort((a, b) => a.start - b.start);
  if (unknownTail) c.warn('部分链式 Ogg 音轨未识别，时长可能不完整。');
  let seconds = 0, previousEnd = -1;
  for (const s of audio) { const duration = Math.max(0, (s.granule! - s.preSkip) / s.rate); seconds = s.start >= previousEnd ? seconds + duration : Math.max(seconds, duration); previousEnd = Math.max(previousEnd, s.end); }
  if (audio.length && !unknownTail) c.duration(seconds, 5);
  if (pages >= MAX_ITEMS * 2) c.warn('Ogg 页面过多，已停止扫描。');
}

/** Unknown/truncated formats return partial metadata and warnings, never an import-breaking exception. */
export function readAudioMetadata(bytes: Uint8Array): AudioMetadata {
  const c = makeContext();
  try {
    if (!(bytes instanceof Uint8Array) || !bytes.length) { c.warn('音频文件为空或无法读取。'); return c.out; }
    const hasV1 = id3v1(bytes, c), start = id3(bytes, 0, bytes.length, c);
    let audioEnd = hasV1 ? bytes.length - 128 : bytes.length, appendedTag = false;
    if (audioEnd >= 20 && ascii(bytes, audioEnd - 10, 3) === '3DI') {
      const size = sync32(bytes, audioEnd - 4);
      if (size !== undefined && size <= audioEnd - 20) {
        const at = audioEnd - 20 - size;
        if (ascii(bytes, at, 3) === 'ID3' && bytes[at + 3] === 4 && id3(bytes, at, audioEnd, c) === audioEnd) { audioEnd = at; appendedTag = true; }
      }
    }
    if (ascii(bytes, start, 4) === 'fLaC') flac(bytes, start, c);
    else if (fits(0, 12, bytes.length) && ['RIFF', 'RIFX', 'RF64'].includes(ascii(bytes, 0, 4)) && ascii(bytes, 8, 4) === 'WAVE') wav(bytes, c);
    else if (ascii(bytes, 0, 4) === 'OggS') ogg(bytes, c);
    else if (fits(0, 8, bytes.length) && ['ftyp', 'moov', 'mdat', 'free', 'wide'].includes(ascii(bytes, 4, 4))) mp4(bytes, c);
    else { if (start || hasV1 || appendedTag) c.out.format = 'MP3'; mp3(bytes, start, audioEnd, c); }
    if (!c.out.format) c.warn('暂不支持此音频格式的标签读取，可继续按文件名导入。');
  } catch { c.warn('部分音频元数据无法读取，已保留可识别的信息。'); }
  return c.out;
}
