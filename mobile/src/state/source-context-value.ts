import { createContext, useContext } from 'react';
import type { Track } from '../lib/model';
import type { SourcePlatform } from '../lib/catalog-search';
import type { SourceDefinitions, SourceScript, SourceStatus } from '../lib/sources';
import type { SourceCheck, SourceStage } from '../lib/source-diagnostics';

export type ResolvedTrack = { url: string; quality: string; sourceId: string; sourceName: string; platform: string };
export type Update = { previous: SourceScript; next: SourceScript };
type Sources = {
  scripts: SourceScript[]; active: SourceScript | undefined; status: SourceStatus; definitions: SourceDefinitions;
  error: string; update: string; busy: boolean; ready: boolean; quality: string; checks: SourceCheck[];
  pendingUpdate: Update | null; previous: Record<string, SourceScript>;
  importArchive: () => Promise<string>;
  importFile: () => Promise<void>; importURL: (url: string) => Promise<boolean>;
  enable: (id: string | null) => Promise<void>; remove: (id: string) => Promise<void>; retry: () => void;
  checkUpdate: (id: string, url: string) => Promise<boolean>; applyUpdate: () => Promise<boolean>; dismissUpdate: () => void; rollback: (id: string) => Promise<void>;
  setQuality: (quality: string) => Promise<void>; resolveTrack: (track: Track) => Promise<string>;
  resolveTrackDetails: (track: Track) => Promise<ResolvedTrack>;
  matchPlaybackTrack: (track: Track, platform: SourcePlatform, signal?: AbortSignal) => Promise<Track>;
  invalidateResolvedTrack: (track: Track) => void;
  prefetchTrack: (track: Track, minimumLifetime?: number, prepared?: (track: Track, media: ResolvedTrack) => void) => void;
  resolveDownload: (track: Track) => Promise<ResolvedTrack>;
  reportCheck: (sourceId: string, stage: SourceStage, ok: boolean, message: string, platform?: string) => void;
  cancelResolve: (next?: Track) => void;
};
export const Context = createContext<Sources | null>(null);
export function useSources() { const context = useContext(Context); if (!context) throw new Error('Missing SourcesProvider'); return context; }
