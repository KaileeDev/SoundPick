import { Library, selectLibrary } from './model';
export function homeLibrary(library: Library) {
  const selected = selectLibrary(library.records), tracks = new Map(selected.tracks.map(t => [t.id, t]));
  const favorites = library.records.filter(r => r.kind === 'favorite' && !r.deleted).sort((a, b) => b.updatedAt - a.updatedAt).flatMap(r => tracks.get(String(r.data.trackId)) || []);
  const recent = library.history.flatMap(id => tracks.get(id) || []);
  const updated = new Map(library.records.filter(r => r.kind === 'playlist').map(r => [r.id, r.updatedAt]));
  const playlists = selected.playlists.sort((a, b) => (updated.get(`playlist:${b.id}`) || 0) - (updated.get(`playlist:${a.id}`) || 0));
  return { favorites, recent, playlists };
}
