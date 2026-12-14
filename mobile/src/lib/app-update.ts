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
    if (!Array.isArray(row.assets)) continue;
    const name = packages[target];
    const asset = row.assets.find((a: { name?: string }) => a?.name === name);
    if (asset?.state !== 'uploaded' || !Number.isSafeInteger(asset.size) || asset.size <= 0 ||
        asset.size > 250 * 1024 * 1024 || typeof asset.digest !== 'string' ||
        !/^sha256:[0-9a-f]{64}$/.test(asset.digest)) continue;
    best = version;
    result = { version: version.join('.'), name, size: Number(asset.size), digest: String(asset.digest).slice(7),
      url: 'https://github.com/' + repo + '/releases/download/' + row.tag_name + '/' + name };
  }
  return result;
}

type Target = keyof typeof packages;
type Release = NonNullable<ReturnType<typeof selectRelease>>;

// Distinguish a completed check (including "up to date") from an unavailable
// response. Never poll a valid manifest, permission error or rate limit.
async function requestRelease(installed: string, target: Target, signal: AbortSignal) {
  try {
    const response = await fetch(releasesApi, { signal, credentials: 'omit' });
    if (!response.ok) {
      if (response.headers?.get('retry-after')) return null;
      return response.status === 408 || response.status >= 500 ? undefined : null;
    }
    const data = await response.json();
    return Array.isArray(data) ? selectRelease(data, installed, target) : undefined;
  } catch { return undefined; }
}

export async function checkRelease(installed: string, target: Target, signal: AbortSignal) {
  return (await requestRelease(installed, target, signal)) ?? null;
}

export function startupRelease(installed: string, target: Target, show: (release: Release) => void) {
  const backoff = [2000, 8000];
  let visible = false, done = false, attempts = 0, due = 0;
  let pending: Release | undefined;
  let active: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function advance() {
    clearTimeout(timer);
    if (done || !visible || active) return;
    if (pending) {
      done = true;
      show(pending);
      return;
    }
    const wait = due - Date.now();
    if (wait > 0) {
      timer = setTimeout(advance, Math.min(wait, backoff[backoff.length - 1]));
      return;
    }

    const request = new AbortController();
    active = request;
    const settle = (result: Release | null | undefined) => {
      // Some transports still resolve after cancellation. Only the owner
      // of the current request may publish or schedule a retry.
      if (active !== request || done) return;
      clearTimeout(timeout);
      active = undefined;
      if (result === null) { done = true; return; }
      if (result) pending = result;
      else if (attempts < backoff.length) due = Date.now() + backoff[attempts++];
      else { done = true; return; }
      advance();
    };
    const timeout = setTimeout(() => {
      request.abort();
      settle(undefined);
    }, 10000);
    timer = timeout;
    void requestRelease(installed, target, request.signal).then(settle);
  }

  return {
    visibility(isActive: boolean) {
      if (visible === isActive || done) return;
      visible = isActive;
      // Keep the deadline for an in-flight request. A successful response
      // received while hidden waits for the next active event.
      if (!active) advance();
    },
    dispose() {
      done = true;
      clearTimeout(timer);
      active?.abort();
      active = undefined;
      pending = undefined;
    },
  };
}
