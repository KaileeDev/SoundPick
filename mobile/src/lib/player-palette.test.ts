/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import { zlibSync } from 'fflate';
import { playerPalette, sampledPngColor } from './player-palette';

// Exercise the filters emitted by native encoders as well as browser canvas PNGs.
function png(filter: number, alpha = 255) {
  const width = 2, height = 2, pixels = [[120, 80, 40, alpha], [40, 120, 80, alpha], [80, 40, 120, alpha], [160, 160, 160, alpha]].flat();
  const stride = width * 4, rows: number[] = [];
  for (let y = 0; y < height; y++) {
    rows.push(filter);
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x, a = x >= 4 ? pixels[i - 4] : 0, b = y ? pixels[i - stride] : 0, c = y && x >= 4 ? pixels[i - stride - 4] : 0;
      const p = a + b - c, da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c);
      const predictor = filter === 1 ? a : filter === 2 ? b : filter === 3 ? Math.floor((a + b) / 2) : filter === 4 ? da <= db && da <= dc ? a : db <= dc ? b : c : 0;
      rows.push((pixels[i] - predictor) & 255);
    }
  }
  const chunk = (type: string, data: Uint8Array) => { const b = Buffer.alloc(data.length + 12); b.writeUInt32BE(data.length); b.write(type, 4); b.set(data, 8); return b; };
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlibSync(Uint8Array.from(rows))), chunk('IEND', new Uint8Array())]).toString('base64');
}

test('native PNG filters and browser PNGs yield the same cover color', () => {
  for (let filter = 0; filter <= 4; filter++) assert.deepEqual(sampledPngColor(png(filter)), [100, 100, 100]);
  assert.equal(sampledPngColor(png(0, 0)), null);
  for (const invalid of ['', 'not png', Buffer.from('arbitrary').toString('base64'), 'A'.repeat(24001)]) assert.equal(sampledPngColor(invalid), null);
});

test('warm and cool covers keep their hue and dark mode changes the surface without changing global theme tokens', () => {
  const warm = playerPalette([125, 108, 76], false), cool = playerPalette([90, 140, 180], false), dark = playerPalette([125, 108, 76], true);
  assert.equal(warm.background, '#7d6c4c');
  assert.notEqual(warm.background, cool.background);
  assert.notEqual(warm.background, dark.background);
  assert.equal(warm.ink, '#090805'); assert.equal(dark.ink, '#FFFDF7');
  assert.notEqual(playerPalette([0, 0, 0], false).background, '#000000');
});
