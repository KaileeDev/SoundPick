/** Shared by the native/web client and the Node 24+ sync server. No platform APIs. */
export type Stamp = { at: number; actor: string };
type Field = Stamp & { value: string };
export type PlaylistEntry = Stamp & { id: string; present: boolean; position: number; positionAt: number; positionActor: string };
export type PlaylistState = { version: 2; fields: { name: Field; description: Field; cover: Field }; entries: PlaylistEntry[] };
export type MergeRecord = { id: string; kind: string; updatedAt: number; deleted: boolean; data: Record<string, unknown> };
const fields = ['name', 'description', 'cover'] as const;
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const time = (v: unknown, ceiling: number) => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= ceiling;
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (object(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
export function validPlaylistState(value: unknown, ceiling: number): value is PlaylistState {
  if (!object(value) || value.version !== 2 || !object(value.fields) || !Array.isArray(value.entries) || value.entries.length > 10000) return false;
  const stamp = (s: Record<string, unknown>) => time(s.at, ceiling) && typeof s.actor === 'string' && idPattern.test(s.actor);
  if (!fields.every(key => { const f = (value.fields as Record<string, unknown>)[key]; return object(f) && stamp(f) && typeof f.value === 'string' && f.value.length <= 16384; })) return false;
  const seen = new Set<string>();
  return value.entries.every(e => {
    if (!object(e) || typeof e.id !== 'string' || !idPattern.test(e.id) || seen.has(e.id) || !stamp(e) || typeof e.present !== 'boolean' || typeof e.position !== 'number' || !Number.isFinite(e.position) || Math.abs(e.position) > 1e9 || !time(e.positionAt, ceiling) || typeof e.positionActor !== 'string' || !idPattern.test(e.positionActor)) return false;
    seen.add(e.id); return true;
  });
}
function compare(a: Stamp, b: Stamp) { return a.at - b.at || (a.actor < b.actor ? -1 : a.actor > b.actor ? 1 : 0); }
function state(record: MergeRecord): PlaylistState {
  if (validPlaylistState(record.data.sync, record.updatedAt)) return record.data.sync;
  const stamp = { at: record.updatedAt, actor: 'migration' };
  return {
    version: 2,
    fields: { name: { ...stamp, value: String(record.data.name ?? '') }, description: { ...stamp, value: String(record.data.description ?? '') }, cover: { ...stamp, value: String(record.data.cover ?? '') } },
    entries: [...new Set((Array.isArray(record.data.trackIds) ? record.data.trackIds : []) as string[])].map((id, position) => ({ id, present: true, ...stamp, position, positionAt: stamp.at, positionActor: stamp.actor })),
  };
}
export function playlistIds(s: PlaylistState): string[] {
  return s.entries.filter(e => e.present).sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map(e => e.id);
}
function materialize(data: Record<string, unknown>, s: PlaylistState): Record<string, unknown> {
  const sorted = { ...s, entries: [...s.entries].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0) };
  return { ...data, name: s.fields.name.value, description: s.fields.description.value, cover: s.fields.cover.value, trackIds: playlistIds(s), sync: sorted };
}
export function migratePlaylist<T extends MergeRecord>(record: T): T {
  return record.kind === 'playlist' && !record.deleted ? { ...record, data: materialize(record.data, state(record)) } : record;
}
export function chooseRecord<T extends MergeRecord>(current: T | undefined, incoming: T): T {
  if (!current) return incoming;
  const winner = incoming.updatedAt > current.updatedAt ? incoming : incoming.updatedAt < current.updatedAt ? current : current.deleted !== incoming.deleted ? incoming.deleted ? incoming : current : canonicalJson(incoming) > canonicalJson(current) ? incoming : current;
  if (current.kind === 'playlist' && incoming.kind === 'playlist' && current.deleted !== incoming.deleted) return current.deleted ? current : incoming;
  if (current.kind !== 'playlist' || incoming.kind !== 'playlist' || current.deleted || incoming.deleted || (!current.data.sync && !incoming.data.sync)) return winner;
  const a = state(current), b = state(incoming), mergedFields = { ...a.fields };
  for (const key of fields) {
    const af = a.fields[key], bf = b.fields[key], order = compare(af, bf);
    mergedFields[key] = order < 0 || (!order && bf.value > af.value) ? bf : af;
  }
  const entries = new Map(a.entries.map(e => [e.id, e]));
  for (const next of b.entries) {
    const old = entries.get(next.id);
    if (!old) { entries.set(next.id, next); continue; }
    // A simultaneous removal wins, regardless of device-id ordering.
    const membership = old.at === next.at && old.present !== next.present ? old.present ? next : old : compare(old, next) < 0 ? next : old;
    const order = compare({ at: old.positionAt, actor: old.positionActor }, { at: next.positionAt, actor: next.positionActor });
    const position = order < 0 || (!order && next.position > old.position) ? next : old;
    entries.set(next.id, { ...membership, position: position.position, positionAt: position.positionAt, positionActor: position.positionActor });
  }
  const merged: PlaylistState = { version: 2, fields: mergedFields, entries: [...entries.values()] };
  return { ...winner, updatedAt: Math.max(current.updatedAt, incoming.updatedAt), data: materialize(winner.data, merged) };
}
export function editPlaylist(current: MergeRecord | undefined, data: Record<string, unknown>, at: number, actor = 'local'): Record<string, unknown> {
  const previous = current && !current.deleted ? state(current) : state({ id: '', kind: 'playlist', updatedAt: 0, deleted: false, data: { trackIds: [] } });
  const next: PlaylistState = { version: 2, fields: { ...previous.fields }, entries: previous.entries.map(e => ({ ...e })) };
  for (const key of fields) if (!current || data[key] !== previous.fields[key].value) next.fields[key] = { at, actor, value: String(data[key] ?? '') };
  const desired = [...new Set(data.trackIds as string[])], wanted = new Set(desired);
  const entries = new Map(next.entries.map(e => [e.id, e]));
  const surviving = playlistIds(previous).filter(id => wanted.has(id));
  const existingOrder = desired.filter(id => entries.get(id)?.present);
  const reordered = surviving.join('\0') !== existingOrder.join('\0');
  for (const e of entries.values()) if (e.present && !wanted.has(e.id)) { e.present = false; e.at = at; e.actor = actor; }
  let previousPosition = -1, survivorIndex = 0, renumber = false;
  desired.forEach((id, index) => {
    let entry = entries.get(id);
    const wasPresent = !!entry?.present;
    if (!entry) entry = { id, present: true, at, actor, position: 0, positionAt: at, positionActor: actor };
    if (!wasPresent) { entry.present = true; entry.at = at; entry.actor = actor; }
    let position = entry.position;
    if (reordered) position = index;
    else if (!wasPresent) {
      const following = entries.get(surviving[survivorIndex]);
      position = following ? (previousPosition + following.position) / 2 : previousPosition + 1;
      // Concurrent inserts can share a rank, and repeated inserts can exhaust a floating-point gap.
      if (position <= previousPosition || (following && position >= following.position) || Math.abs(position) > 1e9) renumber = true;
    }
    if (wasPresent) survivorIndex++;
    if (position !== entry.position || !wasPresent) { entry.position = position; entry.positionAt = at; entry.positionActor = actor; }
    previousPosition = entry.position;
    entries.set(id, entry);
  });
  if (renumber) {
    desired.forEach((id, index) => {
      const entry = entries.get(id)!;
      if (entry.position !== index) {
        entry.position = index;
        entry.positionAt = at;
        entry.positionActor = actor;
      }
    });
  }
  next.entries = [...entries.values()];
  return materialize(data, next);
}
