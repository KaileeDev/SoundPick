import { Gunzip, strFromU8, strToU8 } from 'fflate';
import { sha256 } from '@noble/hashes/sha2.js';
import { CatalogTrack, parseCatalogRows, SourcePlatform } from './catalog-search';
import { isId, isRecord, Library, MAX_LIBRARY_BYTES, MAX_RECORDS, parseBackup, Playlist, RecordWrite, selectLibrary, SyncRecord, Track, utf8Bytes, writeRecords } from './model';

export type PlaylistImport = {
  format: string; tracks: Track[]; playlists: Playlist[]; failed: number; duplicates: number; total: number; warnings: string[]; records?: SyncRecord[];
};
const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown, max = 512) => (typeof value === 'string' || typeof value === 'number') ? String(value).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '';
const platforms = new Set(['kw', 'kg', 'tx', 'wy', 'mg']);
const cap = MAX_LIBRARY_BYTES + 2 * 1024 * 1024;
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => { for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function digest(value: string) { return Array.from(sha256(strToU8(value)), b => b.toString(16).padStart(2, '0')).join('').slice(0, 32); }

/** LX .lxmc files are gzip JSON. Bound output while inflating rather than after allocation. */
export function decodePlaylistFile(bytes: Uint8Array): string {
  if (bytes.byteLength > cap) throw new Error('备份文件超过 18 MiB。');
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return strFromU8(bytes).replace(/^\uFEFF/, '');
  let size = 0; const chunks: Uint8Array[] = [];
  const unzip = new Gunzip(chunk => { size += chunk.length; if (size > cap) throw new Error('备份解压后超过 18 MiB。'); chunks.push(chunk); });
  unzip.onmember = () => { throw new Error('不支持包含多段压缩内容的备份。'); };
  try { for (let offset = 0; offset < bytes.length; offset += 8192) unzip.push(bytes.subarray(offset, offset + 8192), offset + 8192 >= bytes.length); }
  catch (error) { if (error instanceof Error && error.message.includes('18 MiB')) throw error; throw new Error('洛雪压缩备份损坏，无法解压。'); }
  const result = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  if (bytes.length < 18) throw new Error('洛雪压缩备份不完整。');
  const footer = new DataView(bytes.buffer, bytes.byteOffset + bytes.length - 8, 8);
  let crc = 0xffffffff; for (const byte of result) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  if (footer.getUint32(0, true) !== ((crc ^ 0xffffffff) >>> 0) || footer.getUint32(4, true) !== result.length) throw new Error('洛雪压缩备份完整性校验失败，请重新导出。');
  return strFromU8(result).replace(/^\uFEFF/, '');
}

function cover(value: unknown): string {
  const result = text(value, 2048).replace(/^http:/, 'https:');
  try { const url = new URL(result); return url.protocol === 'https:' && !url.username && !url.password ? url.href : 'coast'; } catch { return 'coast'; }
}
export function catalogImportTrack(track: CatalogTrack): Track {
  return { id: track.id, title: track.title, artist: track.artist, album: track.album, duration: track.duration, cover: track.artwork || 'coast', source: 'custom', platform: track.platform, musicInfo: track.musicInfo };
}

/** Interpret LX's documented v1 and v2 music-info shapes without executing any content. */
export function lxImportTrack(value: unknown): Track | undefined {
  const row = object(value), meta = object(row.meta), platform = row.source as SourcePlatform;
  if (!platforms.has(platform)) return;
  const songId = text(meta.songId ?? row.songmid, 100);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(songId)) return;
  const hash = text(meta.hash ?? row.hash);
  if (platform === 'kg' && !/^[a-f\d]{32}$/i.test(hash)) return;
  const copyrightId = text(meta.copyrightId ?? row.copyrightId ?? songId, 100);
  const id = `catalog:${platform}:${platform === 'mg' ? copyrightId : songId}`;
  const interval = text(row.interval, 20), parts = interval.split(':').map(Number);
  const duration = parts.length >= 2 && parts.length <= 3 && parts.every(n => Number.isFinite(n) && n >= 0) ? parts.reduce((a, b) => a * 60 + b, 0) : 0;
  const types = list(meta.qualitys ?? row.types).slice(0, 10).flatMap(value => {
    const q = object(value), type = text(q.type);
    if (!['128k', '320k', 'flac', 'flac24bit'].includes(type)) return [];
    return [{ type, size: typeof q.size === 'string' ? text(q.size, 50) : null, ...(platform === 'kg' && /^[a-f\d]{32}$/i.test(text(q.hash)) ? { hash: text(q.hash) } : {}) }];
  });
  const musicInfo: Record<string, unknown> = {
    source: platform, name: text(row.name), singer: text(row.singer), albumName: text(meta.albumName ?? row.albumName),
    songmid: ['kw', 'kg', 'wy'].includes(platform) && /^\d+$/.test(songId) && Number.isSafeInteger(Number(songId)) ? Number(songId) : songId,
    interval: interval || null, img: cover(meta.picUrl ?? row.img), lrc: null, types,
    _types: Object.fromEntries(types.map(({ type, ...rest }) => [type, rest])), typeUrl: {},
    albumId: text(meta.albumId ?? row.albumId, 100),
    ...(platform === 'kg' ? { hash } : {}),
    ...(platform === 'tx' ? { strMediaMid: text(meta.strMediaMid ?? row.strMediaMid, 100), songId: Number(meta.id ?? row.songId) || 0, albumMid: text(meta.albumMid ?? row.albumMid, 100) } : {}),
    ...(platform === 'mg' ? { copyrightId, contentId: text(row.contentId, 100) } : {}),
  };
  const track: Track = { id, title: text(row.name), artist: text(row.singer), album: text(meta.albumName ?? row.albumName), duration, cover: cover(meta.picUrl ?? row.img), source: 'custom', platform, musicInfo };
  return isId(id) && isRecord({ id: `track:${id}`, kind: 'track', data: { ...track }, deleted: false, updatedAt: 0 }) ? track : undefined;
}

export function parsePlaylistImport(raw: string): PlaylistImport {
  if (utf8Bytes(raw) > cap) throw new Error('备份内容超过 18 MiB。');
  let data: Record<string, unknown>;
  try { let parsed: unknown = JSON.parse(raw); if (typeof parsed === 'string') parsed = JSON.parse(parsed); data = object(parsed); } catch { throw new Error('备份不是有效 JSON。原音乐库未改变。'); }
  if (Array.isArray(data.records)) {
    const records = parseBackup(JSON.stringify(data)), selected = selectLibrary(records);
    return { format: '拾音备份', ...selected, tracks: selected.tracks, playlists: selected.playlists, records, failed: 0, duplicates: 0, total: selected.tracks.length, warnings: [] };
  }
  const type = text(data.type), single = ['playListPart', 'playListPart_v2', 'defautlList'].includes(type);
  if (!single && !['playList', 'playList_v2', 'allData', 'allData_v2'].includes(type)) throw new Error('不支持的备份格式。请选择拾音 JSON（兼容旧版音心乐）或洛雪 .lxmc / JSON 歌单备份。');
  const lists = single ? [data.data] : list(type.startsWith('allData') ? data.playList ?? (data.defaultList && [data.defaultList]) : data.data);
  if (!lists.length || lists.length > 200) throw new Error('备份歌单为空或超过 200 份。');
  const tracks = new Map<string, Track>(), playlists: Playlist[] = []; let failed = 0, duplicates = 0, total = 0;
  for (const [index, value] of lists.entries()) {
    const entry = object(value);
    if (!Array.isArray(entry.list)) throw new Error(`第 ${index + 1} 份歌单缺少歌曲列表，未导入任何数据。`);
    if (entry.list.length > 5000 || total + entry.list.length > MAX_RECORDS) throw new Error('单歌单最多导入 5,000 首，一次最多 10,000 条歌曲。');
    const ids: string[] = [];
    for (const value of entry.list) {
      total++; const track = lxImportTrack(value);
      if (!track) { failed++; continue; }
      if (tracks.has(track.id)) duplicates++; else tracks.set(track.id, track);
      if (!ids.includes(track.id)) ids.push(track.id);
    }
    playlists.push({ id: `lx-${digest(text(entry.id) || `${index}:${text(entry.name)}`)}`, name: text(entry.name, 60) || `洛雪歌单 ${index + 1}`, description: '从洛雪歌单备份导入', cover: cover(entry.cover ?? entry.img), trackIds: ids });
  }
  return { format: '洛雪歌单备份', tracks: [...tracks.values()], playlists, failed, duplicates, total, warnings: failed ? ['本地文件路径、未知平台或缺少歌曲标识的条目无法导入；其余有效歌曲可合并。'] : [] };
}

export function importSummary(plan: PlaylistImport, library: Library) {
  const existing = new Set(selectLibrary(library.records).tracks.map(t => t.id));
  const duplicates = plan.duplicates + plan.tracks.filter(t => existing.has(t.id)).length;
  return { added: plan.tracks.filter(t => !existing.has(t.id)).length, duplicates, failed: plan.failed, playlists: plan.playlists.length };
}

export function applyPlaylistImport(library: Library, plan: PlaylistImport, now = Date.now(), actor = 'local') {
  const selected = selectLibrary(library.records), existing = new Set(selected.tracks.map(t => t.id));
  const writes: RecordWrite[] = plan.tracks.filter(t => !existing.has(t.id)).map(track => ({ kind: 'track', id: track.id, data: { ...track } }));
  for (const playlist of plan.playlists) {
    const previous = selected.playlists.find(p => p.id === playlist.id);
    // Reimporting a previously deleted external list creates a new list; protocol v2
    // keeps the old tombstone so an offline device cannot overwrite the new one.
    const deleted = library.records.some(r => r.id === `playlist:${playlist.id}` && r.deleted);
    const id = deleted ? `${playlist.id}-${now.toString(36)}` : playlist.id;
    writes.push({ kind: 'playlist', id, data: previous ? { ...previous, trackIds: [...new Set([...previous.trackIds, ...playlist.trackIds])] } : { ...playlist, id } });
  }
  for (const record of plan.records ?? []) if (record.kind === 'favorite' && !record.deleted && !selected.favorites.has(String(record.data.trackId))) writes.push({ kind: 'favorite', id: String(record.data.trackId), data: { ...record.data } });
  return writeRecords(library, writes, now, actor);
}

export function playlistLink(value: string): { platform: 'kw' | 'wy' | 'tx'; id: string } {
  let u: URL; try { u = new URL(value.trim()); } catch { throw new Error('请输入完整的公开歌单链接。'); }
  if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.port || value.length > 2048) throw new Error('歌单链接无效。');
  const path = u.pathname + u.hash, query = new URLSearchParams(u.hash.includes('?') ? u.hash.split('?')[1] : u.search);
  let platform: 'kw' | 'wy' | 'tx' | undefined, id = '';
  if (['music.163.com', 'y.music.163.com'].includes(u.hostname) && /playlist/.test(path)) { platform = 'wy'; id = query.get('id') || ''; }
  else if (['www.kuwo.cn', 'kuwo.cn', 'm.kuwo.cn'].includes(u.hostname)) { platform = 'kw'; id = /\/(?:playlist_detail|playlist)\/(\d+)/.exec(path)?.[1] || query.get('pid') || ''; }
  else if (['y.qq.com', 'i.y.qq.com'].includes(u.hostname) && /playlist|playsquare|taoge/.test(path)) { platform = 'tx'; id = /\/(?:playlist|playsquare)\/(\d+)/.exec(path)?.[1] || query.get('id') || query.get('disstid') || ''; }
  if (!platform || !/^\d{1,20}$/.test(id)) throw new Error('目前支持网易云、酷我、QQ 的完整公开歌单链接；短链接请先在浏览器打开，复制展开后的地址。');
  return { platform, id };
}

/** Fetch only fixed public catalogue endpoints, never the user-supplied host or credentials. */
export async function fetchPlaylistImport(value: string, options: { signal?: AbortSignal; fetchImpl?: typeof fetch; onProgress?: (count: number) => void } = {}): Promise<PlaylistImport> {
  const { platform, id } = playlistLink(value), controller = new AbortController();
  const abort = () => controller.abort(); options.signal?.addEventListener('abort', abort, { once: true });
  if (options.signal?.aborted) controller.abort();
  const timer = setTimeout(abort, 60000);
  const request = async (url: string, headers?: Record<string, string>) => {
    const response = await (options.fetchImpl ?? fetch)(url, { signal: controller.signal, credentials: 'omit', redirect: 'error', headers: { Accept: 'application/json', ...headers } });
    if (!response.ok) throw new Error(`平台暂时无法提供歌单（HTTP ${response.status}），原音乐库未改变。`);
    if (Number(response.headers.get('content-length')) > 2 * 1024 * 1024) throw new Error('平台返回的单页内容过大。');
    const raw = await response.text(); if (utf8Bytes(raw) > 2 * 1024 * 1024) throw new Error('平台返回的单页内容过大。');
    try { return object(JSON.parse(raw)); } catch { throw new Error('平台返回了无法识别的数据，请稍后重试。'); }
  };
  let name = '', image = 'coast', expected = 0, received = 0, failed = 0, duplicates = 0;
  let orderedIds: string[] = [];
  const tracks = new Map<string, Track>();
  const ingest = (rows: unknown[]) => {
    if (received + rows.length > 5000) throw new Error('单份歌单最多导入 5,000 首。');
    received += rows.length;
    // Adapt row-by-row so a malformed entry cannot silently vanish from the report.
    for (const row of rows) {
      const adapted = parseCatalogRows(platform, [row]);
      if (!adapted.length) { failed++; continue; }
      const track = catalogImportTrack(adapted[0]);
      if (tracks.has(track.id)) duplicates++; else tracks.set(track.id, track);
    }
    options.onProgress?.(received);
  };
  try {
    if (platform === 'kw') {
      const signatures = new Set<string>();
      for (let page = 0; page < 50; page++) {
        const body = await request(`https://nplserver.kuwo.cn/pl.svc?op=getlistinfo&pid=${id}&pn=${page}&rn=100&encode=utf8&keyset=pl2012&identity=kuwo&pcmp4=1`);
        if (body.result !== 'ok' || !Array.isArray(body.musiclist)) throw new Error('酷我歌单不可访问，可能已设为私密或被移除。');
        name = text(body.title, 60); image = cover(body.pic); expected = Number(body.total) || 0;
        if (expected > 5000) throw new Error('单份歌单最多导入 5,000 首。');
        const rows = body.musiclist.map(value => { const r = object(value); return { ...r, MUSICRID: r.id ?? r.musicrid, SONGNAME: r.name, ARTIST: r.artist, ALBUM: r.album, DURATION: r.duration, ALBUMID: r.albumid }; });
        const signature = JSON.stringify(rows.map(r => r.MUSICRID));
        if (rows.length && signatures.has(signature)) throw new Error('酷我重复返回了同一页，已停止导入，请稍后重试。');
        signatures.add(signature); ingest(rows);
        if (!rows.length || (expected ? received >= expected : rows.length < 100)) break;
      }
    } else if (platform === 'wy') {
      // v6 includes ordered track IDs even when only ten song records are embedded.
      let body = await request(`https://music.163.com/api/v6/playlist/detail?id=${id}&n=100`);
      // The public v3 detail also provides the ordered IDs for native clients
      // when v6 responds with a verification requirement.
      if (body.code === -462) {
        body = await request(`https://music.163.com/api/v3/playlist/detail?id=${id}&n=100`);
        if (body.code === -462) body = await request(`https://music.163.com/api/playlist/detail?id=${id}`);
      }
      const p = object(body.playlist ?? body.result);
      if (body.code !== 200 || p.privacy === 10 || !Array.isArray(p.tracks)) throw new Error('网易云歌单不可访问，可能需要登录、已设为私密或被移除。');
      name = text(p.name, 60); image = cover(p.coverImgUrl); expected = Number(p.trackCount) || p.tracks.length;
      orderedIds = [...new Set(list(p.trackIds).map(r => text(object(r).id)).filter(id => /^\d{1,20}$/.test(id)))];
      expected = Math.max(expected, orderedIds.length);
      if (expected > 5000) throw new Error('单份歌单最多导入 5,000 首。');
      ingest(p.tracks);
      const known = new Set(p.tracks.map(r => text(object(r).id)));
      const missing = orderedIds.filter(id => !known.has(id));
      if (missing.length + received > 5000) throw new Error('单份歌单最多导入 5,000 首。');
      for (let i = 0; i < missing.length; i += 100) {
        const detail = await request(`https://music.163.com/api/song/detail?ids=${encodeURIComponent(JSON.stringify(missing.slice(i, i + 100)))}`);
        if (detail.code !== 200 || !Array.isArray(detail.songs)) throw new Error('网易云部分歌曲信息暂不可用，请重试。');
        const requested = new Set(missing.slice(i, i + 100));
        ingest(detail.songs.filter(r => requested.has(text(object(r).id))));
      }
    } else {
      const body = await request(`https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&new_format=1&disstid=${id}&format=json&platform=yqq.json`, { Referer: 'https://y.qq.com/' });
      const p = object(list(body.cdlist)[0]);
      if (body.code !== 0 || !Array.isArray(p.songlist)) throw new Error('QQ 歌单不可访问，可能需要登录、已设为私密或被移除。');
      name = text(p.dissname, 60); image = cover(p.logo); expected = Number(p.total_song_num ?? p.songnum) || p.songlist.length; ingest(p.songlist);
    }
    if (controller.signal.aborted) throw new Error('歌单导入已取消或超时。');
    failed += Math.max(0, expected - received);
    if (orderedIds.length) {
      const missingCount = orderedIds.filter(id => !tracks.has(`catalog:wy:${id}`)).length;
      failed = Math.max(failed, missingCount);
    }
    if (!tracks.size && expected) throw new Error('没有取得可导入的歌曲，原音乐库未改变。');
    const trackIds = orderedIds.length ? [...new Set([...orderedIds.map(id => `catalog:wy:${id}`).filter(id => tracks.has(id)), ...tracks.keys()])] : [...tracks.keys()];
    return { format: `${{ kw: '酷我', wy: '网易云', tx: 'QQ' }[platform]}公开歌单`, tracks: [...tracks.values()], playlists: [{ id: `online-${platform}-${id}`, name: name || '导入的歌单', description: '从公开平台歌单导入', cover: image, trackIds }], total: Math.max(expected, received), failed, duplicates, warnings: failed ? ['部分歌曲未提供有效信息，可能因登录、隐私或平台限制而无法读取。'] : [] };
  } catch (error) { if (controller.signal.aborted) throw new Error(options.signal?.aborted ? '已取消歌单导入。' : '歌单读取超时，请稍后重试。'); throw error; }
  finally { clearTimeout(timer); options.signal?.removeEventListener('abort', abort); }
}
