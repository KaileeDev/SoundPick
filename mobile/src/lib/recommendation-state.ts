export const RECOMMENDATION_VERSION = 2;
export const RECOMMENDATION_HISTORY_LIMIT = 100;
export type RecommendationFingerprint = { version: number; day: string; taste: string; history: string[] };

/** Read an optional persisted stamp without depending on profile, catalog or recommendation code. */
export function decodeRecommendationFingerprint(value: unknown): RecommendationFingerprint | null {
  try {
    if (typeof value === 'string') { if (value.length > 16_384) return null; value = JSON.parse(value); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const stamp = value as RecommendationFingerprint;
    if (!Number.isSafeInteger(stamp.version) || stamp.version < 1 || stamp.version > 1000
      || typeof stamp.day !== 'string' || !stamp.day.length || stamp.day.length > 128
      || typeof stamp.taste !== 'string' || !/^[a-f0-9]{16}$/.test(stamp.taste)
      || !Array.isArray(stamp.history) || stamp.history.length > RECOMMENDATION_HISTORY_LIMIT
      || !stamp.history.every(key => typeof key === 'string' && /^[a-f0-9]{16}$/.test(key))
      || new Set(stamp.history).size !== stamp.history.length) return null;
    return { version: stamp.version, day: stamp.day, taste: stamp.taste, history: [...stamp.history] };
  } catch { return null; }
}
