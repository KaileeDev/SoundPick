import { Library, migrateLibrary, parseBackup } from './model';
export const LIBRARY_KEY = 'yinxinle.library.v1';
export const MIGRATION_BACKUP_KEY = 'yinxinle.library.before-v2';
export type LibraryStorage = { getItem: (key: string) => Promise<string | null>; setItem: (key: string, value: string) => Promise<void> };
/** A failed backup or migration write leaves the original library untouched. */
export async function loadLibrary(storage: LibraryStorage, initial: Library): Promise<{ library: Library; backup: string | null }> {
  const raw = await storage.getItem(LIBRARY_KEY);
  let backup = await storage.getItem(MIGRATION_BACKUP_KEY);
  if (raw === null) return { library: migrateLibrary(initial), backup };
  const records = parseBackup(raw), parsed = JSON.parse(raw);
  const library = migrateLibrary({ version: parsed.version, records, history: parsed.history ?? [] });
  // Validate before writing either the backup or the upgraded payload.
  parseBackup(JSON.stringify(library));
  if (Number(parsed.version) === 1) {
    if (backup !== null && backup !== raw) throw new Error('升级前备份与当前旧版音乐库不一致，请保留并检查两份数据。');
    if (backup === null) { await storage.setItem(MIGRATION_BACKUP_KEY, raw); backup = raw; }
    await storage.setItem(LIBRARY_KEY, JSON.stringify(library));
  }
  return { library, backup };
}

/** Playing a song updates the short history but normally leaves the library intact. */
export function libraryEncoder() {
  let previous: Library['records'] | undefined;
  let recordsJSON: string;
  return ({ records, version, history }: Library) => {
    if (records !== previous) {
      recordsJSON = JSON.stringify(records);
      previous = records;
    }
    return JSON.stringify({ version, history }).slice(0, -1) + ',"records":' + recordsJSON + '}';
  };
}
