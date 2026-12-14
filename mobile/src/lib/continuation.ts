import type { Track } from './model';

// A failed automatic start may try two further entries. Never wrap to the
// just-finished song, loop on a broken queue, or extend a play-once list.
export function afterUnavailable(queue: Track[], failedId: string, visited: string[], once: boolean) {
  const index = queue.findIndex(t => t.id === failedId);
  if (index < 0 || visited.length >= 3 || visited.includes(failedId)) return;
  const candidate = queue[index + 1] ?? (once ? undefined : queue[0]);
  if (candidate && candidate.id !== failedId && !visited.includes(candidate.id)) return candidate;
}

export function canStageNext(duration: number, position: number, endTimer: boolean, deadline: number | null, now: number) {
  const left = duration - position;
  return !endTimer && left > 0 && left <= 22 && (deadline === null || deadline - now > left * 1000 + 1500);
}
