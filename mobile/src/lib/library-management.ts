import { isRecord, Library, Playlist, RecordWrite, selectLibrary, SyncRecord, Track, writeRecord, writeRecords } from './model';

export type LibraryUndo = {
  label: string;
  tracks: { track: Track; favorite: boolean }[];
  memberships: { playlistId: string; previous: string[]; removed: string[] }[];
  playlist?: Playlist;
};

/** Calculate the entire change before the caller commits it, including capacity checks. */
export function removeLibraryTracks(library: Library, ids: string[], now = Date.now(), actor = 'local') {
  const selected = selectLibrary(library.records), removed = new Set(ids);
  const tracks = selected.tracks.filter(t => removed.has(t.id));
  const undo: LibraryUndo = { label: `已删除 ${tracks.length} 首音乐`, tracks: tracks.map(track => ({ track, favorite: selected.favorites.has(track.id) })), memberships: [] };
  const writes: RecordWrite[] = [];
  for (const playlist of selected.playlists) {
    const affected = playlist.trackIds.filter(id => removed.has(id));
    if (!affected.length) continue;
    undo.memberships.push({ playlistId: playlist.id, previous: playlist.trackIds, removed: affected });
    writes.push({ kind: 'playlist', id: playlist.id, data: { ...playlist, trackIds: playlist.trackIds.filter(id => !removed.has(id)) } });
  }
  for (const track of tracks) {
    writes.push({ kind: 'track', id: track.id, data: {}, deleted: true });
    if (selected.favorites.has(track.id)) writes.push({ kind: 'favorite', id: track.id, data: { trackId: track.id }, deleted: true });
  }
  const next = writeRecords(library, writes, now, actor);
  return { library: { ...next, history: next.history.filter(id => !removed.has(id)) }, undo };
}

export function removePlaylistTracks(library: Library, playlistId: string, ids: string[], now = Date.now(), actor = 'local') {
  const playlist = selectLibrary(library.records).playlists.find(p => p.id === playlistId);
  if (!playlist) throw new Error('这份歌单已不存在。');
  const removed = playlist.trackIds.filter(id => ids.includes(id));
  const undo: LibraryUndo = { label: `已从歌单移除 ${removed.length} 首`, tracks: [], memberships: [{ playlistId, previous: playlist.trackIds, removed }] };
  return { library: writeRecord(library, 'playlist', playlistId, { ...playlist, trackIds: playlist.trackIds.filter(id => !removed.includes(id)) }, false, now, actor), undo };
}

/** Reinsert beside surviving neighbours without replacing edits or additions made afterwards. */
function restorePositions(current: string[], previous: string[], removed: string[]) {
  const present = new Set(current), wanted = new Set(removed), before = new Map<string, string[]>(), tail: string[] = [];
  let following: string | undefined, lastSurvivor: string | undefined;
  for (let index = previous.length - 1; index >= 0; index--) {
    const id = previous[index];
    if (present.has(id)) { following = id; lastSurvivor ??= id; continue; }
    if (!wanted.has(id)) continue;
    if (following) { const bucket = before.get(following) ?? []; bucket.push(id); before.set(following, bucket); } else tail.push(id);
  }
  const result: string[] = [], trailing = tail.reverse();
  for (const id of current) { result.push(...(before.get(id)?.reverse() ?? []), id); if (id === lastSurvivor) result.push(...trailing); }
  if (!lastSurvivor) result.push(...trailing);
  return result;
}

export function undoLibraryChange(library: Library, undo: LibraryUndo, restoredPlaylistId: string, now = Date.now(), actor = 'local') {
  const writes: RecordWrite[] = [], records = new Map(library.records.map(r => [r.id, r]));
  for (const { track, favorite } of undo.tracks) {
    const current = records.get(`track:${track.id}`);
    if (current && !current.deleted) continue;
    writes.push({ kind: 'track', id: track.id, data: { ...track } });
    if (favorite) writes.push({ kind: 'favorite', id: track.id, data: { trackId: track.id } });
  }
  for (const membership of undo.memberships) {
    const record = records.get(`playlist:${membership.playlistId}`), playlist = record && !record.deleted ? record.data as unknown as Playlist : undefined;
    if (playlist) writes.push({ kind: 'playlist', id: playlist.id, data: { ...playlist, trackIds: restorePositions(playlist.trackIds, membership.previous, membership.removed) } });
  }
  // Playlist deletion is permanent in protocol v2; a new ID restores the list safely
  // even when an offline device later sends the original deletion tombstone.
  if (undo.playlist) writes.push({ kind: 'playlist', id: restoredPlaylistId, data: { ...undo.playlist, id: restoredPlaylistId } });
  return writeRecords(library, writes, now, actor);
}

export function reorderPlaylist(library: Library, playlistId: string, fromId: string, toIndex: number, now = Date.now(), actor = 'local') {
  const playlist = selectLibrary(library.records).playlists.find(p => p.id === playlistId);
  if (!playlist) throw new Error('这份歌单已不存在。');
  const from = playlist.trackIds.indexOf(fromId);
  if (from < 0 || !Number.isInteger(toIndex)) return library;
  const ids = [...playlist.trackIds]; ids.splice(from, 1); ids.splice(Math.min(ids.length, Math.max(0, toIndex)), 0, fromId);
  return writeRecord(library, 'playlist', playlistId, { ...playlist, trackIds: ids }, false, now, actor);
}

export function updatePlaylistDetails(library: Library, original: Playlist, edited: Pick<Playlist, 'name' | 'description' | 'cover'>, now = Date.now(), actor = 'local') {
  const record = library.records.find(r => r.id === `playlist:${original.id}` && !r.deleted);
  if (!record) throw new Error('这份歌单已不存在。');
  const data = { ...record.data };
  for (const key of ['name', 'description', 'cover'] as const) {
    if (edited[key] !== original[key]) data[key] = edited[key];
  }
  return writeRecord(library, 'playlist', original.id, data, false, now, actor);
}

export function libraryBackup(library: Pick<Library, 'version' | 'records'>): string {
  return JSON.stringify({ version: library.version, records: library.records });
}

export function playlistBackup(library: Library, playlistId: string): string {
  const record = library.records.find(r => r.id === `playlist:${playlistId}` && !r.deleted);
  if (!record) throw new Error('这份歌单已不存在。');
  const playlist = record.data as unknown as Playlist;
  const ids = new Set(playlist.trackIds.map(id => `track:${id}`));
  const records: SyncRecord[] = [record, ...library.records.filter(r => r.kind === 'track' && !r.deleted && ids.has(r.id))];
  if (!records.every(r => isRecord(r))) throw new Error('歌单数据无效，暂时无法导出。');
  return libraryBackup({ version: library.version, records });
}
