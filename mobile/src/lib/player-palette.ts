import { unzlibSync } from 'fflate';

export type RGB = readonly [number, number, number];
export type PlayerPalette = { background: string; highlight: string; ink: string; muted: string; edge: string; glass: string };
export const FALLBACK_PLAYER_COLOR: RGB = [125, 108, 76];
const byte = (value: number) => Math.max(0, Math.min(255, Math.round(value)));
const hex = (rgb: RGB) => `#${rgb.map(n => byte(n).toString(16).padStart(2, '0')).join('')}`;
const mix = (a: RGB, b: RGB, amount: number): RGB => [0, 1, 2].map(i => a[i] * (1 - amount) + b[i] * amount) as unknown as RGB;
export function transparentColor(color: string, opacity: number) {
  const n = Number.parseInt(color.slice(1), 16);
  return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${opacity})`;
}
export function playerPalette(color: RGB, dark: boolean): PlayerPalette {
  // Keep the cover's hue. Lift very dark covers enough for the light presentation.
  const brightness = color[0] * .2126 + color[1] * .7152 + color[2] * .0722;
  const base = dark ? mix(color, [0, 0, 0], .68) : brightness < 108 ? mix(color, [196, 190, 177], (108 - brightness) / (190 - brightness)) : color;
  const ink = dark ? '#FFFDF7' : '#090805';
  return { background: hex(base), highlight: hex(mix(base, dark ? [255, 255, 255] : [225, 220, 209], dark ? .09 : .32)), ink, muted: transparentColor(ink, .74), edge: hex(mix(base, [0, 0, 0], dark ? .14 : .07)), glass: transparentColor(ink, dark ? .1 : .07) };
}

/** Read only the tiny, non-interlaced PNG produced by our 8×8 image sampler. */
export function sampledPngColor(base64: string): RGB | null {
  if (!base64 || base64.length > 24000) return null;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const input = base64.replace(/=+$/, '');
  if (!/^[A-Za-z0-9+/]+$/.test(input)) return null;
  const bytes = new Uint8Array(Math.floor(input.length * 6 / 8));
  let bits = 0, count = 0, offset = 0;
  for (const char of input) { bits = bits * 64 + alphabet.indexOf(char); count += 6; if (count >= 8) { count -= 8; bytes[offset++] = bits >> count & 255; bits &= (1 << count) - 1; } }
  const u32 = (i: number) => bytes[i] * 16777216 + bytes[i + 1] * 65536 + bytes[i + 2] * 256 + bytes[i + 3];
  if (bytes.length < 45 || u32(0) !== 0x89504e47 || u32(4) !== 0x0d0a1a0a || u32(12) !== 0x49484452) return null;
  const width = u32(16), height = u32(20), channels = bytes[25] === 6 ? 4 : bytes[25] === 2 ? 3 : 0;
  if (width < 1 || height < 1 || width > 8 || height > 8 || bytes[24] !== 8 || !channels || bytes[28] !== 0) return null;
  const chunks: Uint8Array[] = [];
  for (let p = 8; p + 12 <= bytes.length;) {
    const size = u32(p); if (size > bytes.length - p - 12) return null;
    if (u32(p + 4) === 0x49444154) chunks.push(bytes.subarray(p + 8, p + 8 + size));
    p += size + 12;
  }
  if (!chunks.length) return null;
  const compressed = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.length, 0));
  let p = 0; for (const chunk of chunks) { compressed.set(chunk, p); p += chunk.length; }
  const stride = width * channels;
  try {
    const raw = unzlibSync(compressed, { out: new Uint8Array((stride + 1) * height) });
    const pixels = new Uint8Array(stride * height);
    const sums = [0, 0, 0]; let weight = 0;
    for (let y = 0; y < height; y++) {
      const filter = raw[y * (stride + 1)]; if (filter > 4) return null;
      for (let x = 0; x < stride; x++) {
        const i = y * stride + x, left = x >= channels ? pixels[i - channels] : 0, above = y ? pixels[i - stride] : 0, upperLeft = y && x >= channels ? pixels[i - stride - channels] : 0;
        const prediction = left + above - upperLeft, dl = Math.abs(prediction - left), da = Math.abs(prediction - above), du = Math.abs(prediction - upperLeft);
        const paeth = dl <= da && dl <= du ? left : da <= du ? above : upperLeft;
        pixels[i] = raw[y * (stride + 1) + x + 1] + (filter === 1 ? left : filter === 2 ? above : filter === 3 ? Math.floor((left + above) / 2) : filter === 4 ? paeth : 0) & 255;
      }
      for (let x = 0; x < width; x++) {
        const i = y * stride + x * channels, alpha = channels === 4 ? pixels[i + 3] / 255 : 1;
        weight += alpha; for (let c = 0; c < 3; c++) sums[c] += pixels[i + c] * alpha;
      }
    }
    return weight ? sums.map(sum => byte(sum / weight)) as unknown as RGB : null;
  } catch { return null; }
}

/** Keep compact text legible across the whole phone surface, even for black,
 * saturated or transparent artwork. The original wide stage keeps its hues. */
export function compactPalette(color: RGB, dark: boolean): PlayerPalette {
  const base = mix(color, dark ? [8, 11, 16] : [246, 244, 239], dark ? .79 : .62);
  const ink = dark ? '#FFFDF7' : '#090805';
  return {
    background: hex(base), ink, muted: transparentColor(ink, .73),
    highlight: hex(mix(base, color, dark ? .09 : .14)),
    edge: hex(mix(base, dark ? [0, 0, 0] : [255, 255, 255], .18)),
    glass: transparentColor(ink, dark ? .13 : .1),
  };
}
