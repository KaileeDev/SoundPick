import { strFromU8, unzipSync } from 'fflate';
import { parseSource, SOURCE_COUNT_LIMIT, SOURCE_LIMIT, type SourceScript } from './sources';

export const ARCHIVE_LIMIT = 12 * 1024 * 1024;

export function mergeSourceArchive(current: SourceScript[], bytes: Uint8Array) {
  if (bytes.length < 22 || bytes.length > ARCHIVE_LIMIT) throw new Error('请选择不超过 12 MB 的 ZIP 音源包。');
  let count = 0, total = 0, entries = 0;
  const files = unzipSync(bytes, { filter(file) {
    if (++entries > 1000) throw new Error('压缩包条目过多。');
    if (!/\.js$/i.test(file.name) || /(^|\/)(__MACOSX\/|\._)/.test(file.name)) return false;
    const size = Math.max(file.size, file.originalSize);
    total += size;
    if (!Number.isSafeInteger(size) || size > SOURCE_LIMIT || total > ARCHIVE_LIMIT || ++count > 128) {
      throw new Error('压缩包超过限制，最多 128 个脚本，每个 2 MB，合计 12 MB。');
    }
    return true;
  } });
  if (Object.keys(files).length !== count) throw new Error('压缩包存在重名路径，请整理后重试。');
  const scripts = current.slice();
  const key = (script: SourceScript) => script.name.trim().toLowerCase().replace(/\s+/g, ' ');
  const ids = new Set(current.map(s => s.id)), names = new Set(current.map(key));
  let duplicates = 0, invalid = 0;
  for (const content of Object.values(files)) {
    let script: SourceScript;
    try { script = parseSource(strFromU8(content), 'source.js'); }
    catch { invalid++; continue; }
    if (ids.has(script.id) || names.has(key(script))) { duplicates++; continue; }
    if (scripts.length >= SOURCE_COUNT_LIMIT) throw new Error('导入后将超过 ' + SOURCE_COUNT_LIMIT + ' 个音源，未保存更改。');
    ids.add(script.id);
    names.add(key(script));
    scripts.push(script);
  }
  if (!count || invalid === count) throw new Error('压缩包中没有可识别的洛雪 .js 音源。');
  return { scripts, added: scripts.length - current.length, duplicates, invalid };
}
