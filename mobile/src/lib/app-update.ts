const repo = 'KaileeDev/SoundPick';
export const releasesApi = 'https://api.github.com/repos/' + repo + '/releases?per_page=30';
export const packages = {
  android: 'yinxinle-android-arm64.apk',
  ios: 'yinxinle-ios-arm64-trollstore.ipa',
  legacy: 'yinxinle-ios14-17-arm64-trollstore.ipa',
  mac: 'SoundPick-macos-arm64.zip',
};

function parts(tag: unknown) {
  if (typeof tag !== 'string' || !/^v?(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(tag)) return null;
  return tag.replace(/^v/, '').split('.').map(Number);
}
function newer(a: number[], b: number[]) {
  return (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;
}

export function selectRelease(data: unknown, installed: string, target: keyof typeof packages) {
  let best = parts(installed);
  if (!best || !Array.isArray(data)) return null;
  let result = null;
  for (const row of data) {
    const version = parts(row?.tag_name);
    if (!version || row.draft !== false || row.prerelease !== false || !newer(version, best)) continue;
    if (!Array.isArray(row.assets) || !row.assets.some((a: { name?: string; state?: string; size?: number }) =>
      a?.name === packages[target] && a.state === 'uploaded' && Number(a.size) > 0)) continue;
    best = version;
    result = { version: version.join('.'), url: 'https://github.com/' + repo + '/releases/tag/' + row.tag_name };
  }
  return result;
}

export async function checkRelease(installed: string, target: keyof typeof packages, signal: AbortSignal) {
  try {
    const response = await fetch(releasesApi, { signal, credentials: 'omit' });
    if (response.ok) return selectRelease(await response.json(), installed, target);
  } catch { /* Offline startup and cancellation are silent. */ }
  return null;
}
