import { useEffect, useState } from 'react';
import { Image } from 'react-native';
import { highResolutionCover } from '../lib/cover-resolution';

// Deduplicate visible large covers. RN owns the image cache; we only retain
// bounded preload promises, and a failed image can be retried on a later mount.
const preloads = new Map<string, Promise<boolean>>();
function preload(uri: string): Promise<boolean> {
  const existing = preloads.get(uri);
  if (existing) return existing;
  const task = Image.prefetch(uri).then(ok => ok !== false).catch(() => false).then(ok => {
    if (!ok) preloads.delete(uri);
    return ok;
  });
  preloads.set(uri, task);
  while (preloads.size > 48) preloads.delete(preloads.keys().next().value!);
  return task;
}
export function useHighResolutionCover(cover: string, enabled: boolean, displayPixels = 1000): string {
  const [loaded, setLoaded] = useState<{ cover: string; uri: string } | null>(null);
  const preferred = enabled ? highResolutionCover(cover, displayPixels) : cover;
  useEffect(() => {
    if (preferred === cover) return;
    let alive = true;
    void (async () => {
      const standard = highResolutionCover(cover);
      const candidates = standard !== cover && standard !== preferred ? [preferred, standard] : [preferred];
      for (const uri of candidates) {
        const ready = await preload(uri);
        if (!alive) return;
        if (ready) { setLoaded({ cover, uri }); return; }
      }
    })();
    return () => { alive = false; };
  }, [cover, preferred]);
  return enabled && loaded?.cover === cover ? loaded.uri : cover;
}
