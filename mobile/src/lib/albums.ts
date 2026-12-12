import { Track } from './model';

export type Album = { id: string; name: string; artist: string; cover: string; description: string; trackIds: string[]; tracks: Track[] };

const normalized = (text: string) => text.trim().normalize('NFKC').toLocaleLowerCase();

/** Derived from the library, so imports and removals need no second persisted catalogue. */
export function libraryAlbums(tracks: Track[]): Album[] {
  const groups = new Map<string, Album>();
  for (const track of tracks) {
    const name = track.album.trim() || '未知专辑';
    const albumArtist = track.musicInfo?.albumArtist;
    const artist = (typeof albumArtist === 'string' && albumArtist.trim() ? albumArtist : track.artist).trim() || '未知歌手';
    const id = JSON.stringify([normalized(name), normalized(artist)]);
    let album = groups.get(id);
    if (!album) {
      album = { id, name, artist, cover: track.cover, description: artist, trackIds: [], tracks: [] };
      groups.set(id, album);
    }
    album.trackIds.push(track.id);
    album.tracks.push(track);
  }
  return [...groups.values()];
}
