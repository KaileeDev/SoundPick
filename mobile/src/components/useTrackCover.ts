import { useEffect, useState } from 'react';
import { musicArtwork } from '../lib/artwork-store';
import type { Track } from '../lib/model';
import { neteaseCoverMetadata, neteaseTrackId } from '../lib/netease-artwork';

/** Older saved songs may still contain the built-in cover instead of a URL. */
export function useTrackCover(track?: Track, enabled = true): string {
  const id = neteaseTrackId(track);
  const cover = track && id ? neteaseCoverMetadata(track) : track?.cover ?? '';
  const needsLookup = enabled && !!id && !/^(https:\/\/|data:image\/)/.test(cover);
  const name = track?.title ?? '', artist = track?.artist ?? '';
  const [loaded, setLoaded] = useState<{ id: string; cover: string }>();
  useEffect(() => {
    if (!needsLookup) return;
    let alive = true;
    void musicArtwork({ kind: 'album', name, artist, neteaseId: id }).then(url => {
      if (alive && url) setLoaded({ id, cover: url });
    });
    return () => { alive = false; };
  }, [id, name, artist, needsLookup]);
  return needsLookup && loaded?.id === id ? loaded.cover : cover;
}
