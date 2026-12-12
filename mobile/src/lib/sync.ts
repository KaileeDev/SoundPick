import { sha256 } from '@noble/hashes/sha2.js';
import { migratePlaylist } from './playlist-sync';
import { isId, isRecord, MAX_RECORDS, mergeRecords, SyncRecord, stableJSON, utf8Bytes } from './model';

/** enabled means connected; autoSync only controls automatic requests. */
export type SyncConfig = { url: string; key: string; enabled: boolean; autoSync?: boolean; sharePlayback?: boolean };
export const defaultSync: SyncConfig = { url: '', key: '', enabled: false, autoSync: true, sharePlayback: false };
const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 18 * 1024 * 1024;

export function validateSyncURL(value: string) {
  let u: URL;
  try { u = new URL(value); } catch { throw new Error('请输入完整的服务地址，例如 https://music.example.com'); }
  if (u.username || u.password || u.search || u.hash) throw new Error('服务地址不能包含密码、查询参数或片段。');
  const privateHost = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(u.hostname) || u.hostname.endsWith('.local');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && privateHost)) throw new Error('公网同步请使用 HTTPS；HTTP 仅用于可信局域网。');
  return u.toString().replace(/\/+$/, '');
}

export type SyncTicket = { generation: number; controller: AbortController };

/** Invalidation immediately makes old responses ineligible, even if fetch ignores abort. */
export class SyncSession {
  private revision = 0;
  private active: SyncTicket | null = null;
  get generation() { return this.revision; }
  begin(): SyncTicket | null {
    if (this.active) return null;
    const ticket = { generation: this.revision, controller: new AbortController() };
    this.active = ticket;
    return ticket;
  }
  isCurrent(ticket: SyncTicket) {
    return this.active === ticket && ticket.generation === this.revision && !ticket.controller.signal.aborted;
  }
  finish(ticket: SyncTicket) { if (this.active === ticket) this.active = null; }
  invalidate() {
    this.revision += 1;
    this.active?.controller.abort();
    this.active = null;
    return this.revision;
  }
}

export function automaticSyncEnabled(config: SyncConfig) {
  return config.enabled && config.autoSync !== false;
}

export function syncBatches(deviceId: string, records: SyncRecord[]): SyncRecord[][] {
  if (!isId(deviceId)) throw new Error('设备标识无效，请重新打开应用。');
  if (records.length > MAX_RECORDS || !records.every(record => isRecord(record))) throw new Error('音乐库含有无效同步数据，请检查备份。');
  const baseBytes = utf8Bytes(JSON.stringify({ deviceId, records: [] }));
  const batches: SyncRecord[][] = [];
  let batch: SyncRecord[] = [], bytes = baseBytes;
  for (const record of records) {
    const size = utf8Bytes(JSON.stringify(record));
    if (bytes + size + (batch.length ? 1 : 0) > MAX_REQUEST_BYTES) {
      batches.push(batch); batch = []; bytes = baseBytes;
    }
    bytes += size + (batch.length ? 1 : 0);
    batch.push(record);
  }
  if (batch.length || !batches.length) batches.push(batch);
  return batches;
}

export async function exchange(config: SyncConfig, deviceId: string, records: SyncRecord[], signal?: AbortSignal): Promise<SyncRecord[]> {
  const url = validateSyncURL(config.url);
  if (config.key.length < 16 || config.key.length > 1024 || config.key.trim() !== config.key) throw new Error('同步密钥需要 16–1024 个字符，前后不能有空格。');
  if (!records.every(record => isRecord(record))) throw new Error('音乐库含有无效同步数据，请检查备份。');
  const batches = syncBatches(deviceId, records.filter(r => r.kind !== 'playback' || r.id === `playback:${deviceId}`).map(migratePlaylist));
  let result: SyncRecord[] = [];
  for (const batch of batches) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort);
    if (signal?.aborted) controller.abort();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(`${url}/v2/sync`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.key}` },
        body: JSON.stringify({ deviceId, records: batch }), signal: controller.signal,
      });
      if (!response.ok) throw new Error(response.status === 404 || response.status === 426 ? '同步协议不兼容，请将同步服务器和所有设备升级到 0.3.0 或更新版本。' : response.status === 401 ? '同步密钥不正确，请检查后重试。' : response.status === 413 ? '音乐库超出服务容量，请检查同步服务。' : `同步服务返回错误（${response.status}），请稍后重试。`);
      if (Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) throw new Error('同步数据超出大小限制。');
      const text = await response.text();
      if (utf8Bytes(text) > MAX_RESPONSE_BYTES) throw new Error('同步数据超出大小限制。');
      const body = JSON.parse(text);
      if (!body || body.protocol !== 2 || !Number.isSafeInteger(body.syncedAt) || !Array.isArray(body.records) || body.records.length > MAX_RECORDS || !body.records.every((record: unknown) => isRecord(record))) throw new Error('服务返回的数据格式不兼容。');
      result = mergeRecords(body.records);
    } catch (error) {
      if (signal?.aborted) throw new Error('同步已取消。');
      if (error instanceof Error && error.name === 'AbortError') throw new Error('连接超时，请检查服务地址和网络。');
      throw error;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
    }
  }
  return result;
}

/** Pairing codes are credentials; generated only on a user's explicit action. */
export function createPairingCode(config: SyncConfig, now = Date.now()): string {
  const url = validateSyncURL(config.url);
  if (config.key.length < 16 || config.key.length > 1024 || config.key.trim() !== config.key) throw new Error('请先保存有效的同步设置。');
  return `yinxinle-pair:${encodeURIComponent(JSON.stringify({ version: 1, url, key: config.key, expiresAt: now + 10 * 60_000 }))}`;
}
export function parsePairingCode(code: string, now = Date.now()): SyncConfig {
  try {
    if (code.length > 12000 || !code.trim().startsWith('yinxinle-pair:')) throw new Error();
    const value = JSON.parse(decodeURIComponent(code.trim().slice('yinxinle-pair:'.length)));
    if (value.version !== 1 || !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= now || value.expiresAt > now + 10 * 60_000 || typeof value.key !== 'string' || value.key.trim() !== value.key || value.key.length < 16 || value.key.length > 1024) throw new Error();
    return { url: validateSyncURL(value.url), key: value.key, enabled: true, autoSync: true, sharePlayback: false };
  } catch { throw new Error('配对码无效或已过期，请在已连接设备上重新生成。'); }
}

export function recordDigest(record: SyncRecord): string {
  const bytes = Uint8Array.from(unescape(encodeURIComponent(stableJSON(record))), c => c.charCodeAt(0));
  return Array.from(sha256(bytes), b => b.toString(16).padStart(2, '0')).join('');
}
export function pendingRecords(records: SyncRecord[], acknowledged: Record<string, string>, deviceId: string): SyncRecord[] {
  return records.filter(record => (record.kind !== 'playback' || record.id === `playback:${deviceId}`) && acknowledged[record.id] !== recordDigest(record));
}
