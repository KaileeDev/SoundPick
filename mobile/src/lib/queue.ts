import { Track } from './model';
import { sameRecording } from './recording-identity';
export function queueTrack(queue: Track[], track: Track, currentId: string, placement: 'next' | 'end'): Track[] {
  if (placement === 'next' && queue.some(t => t.id === currentId && sameRecording(t, track))) return queue;
  if (placement === 'end' && queue.some(t => sameRecording(t, track))) return queue;
  const next = queue.filter(t => !sameRecording(t, track));
  if (next.length >= 10000) throw new Error('播放队列最多支持 10,000 首音乐。');
  if (placement === 'end') return [...next, track];
  const index = next.findIndex(t => t.id === currentId); next.splice(index < 0 ? 0 : index + 1, 0, track); return next;
}
export function moveQueueTrack(queue: Track[], id: string, index: number): Track[] {
  const from = queue.findIndex(t => t.id === id);
  if (from < 0 || !Number.isInteger(index)) return queue;
  const next = [...queue]; const [track] = next.splice(from, 1); next.splice(Math.max(0, Math.min(next.length, index)), 0, track); return next;
}

/** Audio and artwork should prepare the same song. Never sample shuffle in advance. */
export function upcomingTrack(queue: Track[], currentId: string, priorityId: string | null, ordered: boolean, playOnce: boolean) {
  if (priorityId) {
    const priority = queue.find(track => track.id === priorityId);
    if (priority) return priority;
  }
  if (!ordered || !queue.length) return;
  const next = queue.findIndex(track => track.id === currentId) + 1;
  return queue[next] ?? (playOnce ? undefined : queue[0]);
}
