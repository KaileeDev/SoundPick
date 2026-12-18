import { normalizeLyricOffset, ParsedLyrics } from './lyrics';
import { Track, utf8Bytes } from './model';

const MAX_MEDIA_LYRIC_BYTES = 64 * 1024;
// Allow for the measured display delay of the ColorOS card.
const COLOR_OS_LYRIC_LEAD_MS = 200;
const MAX_SPEAKER_CUE_GAP_MS = 400;

/** ColorOS reads timed LRC from the existing Android media session. */
export function colorOsLyricInfo(track: Pick<Track, 'id' | 'title' | 'artist'>, lyrics: ParsedLyrics, offset: number) {
  if (!lyrics.synced || !lyrics.lines.some(line => line.text)) return undefined;

  const userDelayMs = normalizeLyricOffset(offset) * 1000;
  const timedLines = new Map<number, string>();
  let speaker = '';
  for (const [index, line] of lyrics.lines.entries()) {
    const next = lyrics.lines[index + 1];
    const shortSpeakerCue = /^(?:男|女|合|合唱)\s*[:：]$/.test(line.text) && next?.text
      && Math.round((next.time - line.time) * 1000) <= MAX_SPEAKER_CUE_GAP_MS;
    if (shortSpeakerCue) {
      // Avoid starting a second card animation just before the sung line.
      speaker = line.text;
      continue;
    }
    const timeMs = Math.max(0, Math.round(line.time * 1000) + userDelayMs - COLOR_OS_LYRIC_LEAD_MS);
    timedLines.set(timeMs, speaker + line.text.replace(/\s*\n\s*/g, ' '));
    speaker = '';
  }

  const lyric = Array.from(timedLines, ([timeMs, text]) => {
    const minutes = String(Math.floor(timeMs / 60_000)).padStart(2, '0');
    const seconds = ((timeMs % 60_000) / 1000).toFixed(3).padStart(6, '0');
    return `[${minutes}:${seconds}]${text}`;
  }).join('\n');
  const payload = JSON.stringify({ songId: track.id, songName: track.title, artist: track.artist, lyricType: 0, noLyric: false, lyric });
  return utf8Bytes(payload) <= MAX_MEDIA_LYRIC_BYTES ? payload : undefined;
}

// NiceAperture uses the subtitle of the system playback card. Send only the
// primary line at each timestamp, leaving translations in the in-app view.
export function islandTimeline(lyrics: ParsedLyrics | undefined, offset: number) {
  const times: number[] = [], lines: string[] = [];
  if (!lyrics?.synced) return { times, lines };
  const delay = normalizeLyricOffset(offset);
  for (const line of lyrics.lines) {
    const time = Math.max(0, Math.round((line.time + delay) * 1000) / 1000);
    const text = Array.from(line.text.split('\n', 1)[0].trim()).slice(0, 256).join('');
    // A negative offset may move several cues to the beginning.
    if (times.at(-1) === time) lines[lines.length - 1] = text;
    else { times.push(time); lines.push(text); }
  }
  return { times, lines };
}
