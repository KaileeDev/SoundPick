import { audioAssets } from '../data/catalog';
import type { Track } from './model';

/** Sync restores metadata, not audio. A local tag alone is not proof of a working copy. */
export function isDevicePlayable(track: Track, byId: ReadonlyMap<string, { exists: boolean }>): boolean {
  return track.source === 'demo'
    ? Object.prototype.hasOwnProperty.call(audioAssets, track.id)
    : byId.get(track.id)?.exists === true;
}
