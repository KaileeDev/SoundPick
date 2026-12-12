/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { readAudioMetadata } from './audio-metadata';

const a = (value: string) => Uint8Array.from(value, char => char.charCodeAt(0) & 255);
const u = (value: string) => new TextEncoder().encode(value);
const concat = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((sum, b) => sum + b.length, 0)); let p = 0; for (const b of parts) { out.set(b, p); p += b.length; } return out; };
const n32 = (value: number, little = false) => { const out = new Uint8Array(4); new DataView(out.buffer).setUint32(0, value, little); return out; };
const n16 = (value: number, little = false) => { const out = new Uint8Array(2); new DataView(out.buffer).setUint16(0, value, little); return out; };
const n64 = (value: number, little = false) => little ? concat(n32(value % 4294967296, true), n32(Math.floor(value / 4294967296), true)) : concat(n32(Math.floor(value / 4294967296)), n32(value % 4294967296));
const synchsafe = (size: number) => Uint8Array.of(size >>> 21 & 127, size >>> 14 & 127, size >>> 7 & 127, size & 127);
const utf16 = (value: string, little = true, bom = true) => concat(bom ? little ? Uint8Array.of(255, 254) : Uint8Array.of(254, 255) : new Uint8Array(), ...value.split('').map(ch => n16(ch.charCodeAt(0), little)));
const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jCqkAAAAASUVORK5CYII=', 'base64'));
const jpeg = new Uint8Array(readFileSync(new URL('../../assets/covers/coast.jpg', import.meta.url)));
function frame(id: string, data: Uint8Array, version = 3, flags = 0) { return version === 2 ? concat(a(id), Uint8Array.of(data.length >>> 16, data.length >>> 8 & 255, data.length & 255), data) : concat(a(id), version === 4 ? synchsafe(data.length) : n32(data.length), Uint8Array.of(0, flags), data); }
function tag(frames: Uint8Array[], version = 3, flags = 0, extended = new Uint8Array()) { const body = concat(extended, ...frames); const header = concat(a('ID3'), Uint8Array.of(version, 0, flags), synchsafe(body.length)); return concat(header, body, version === 4 && flags & 16 ? concat(a('3DI'), header.subarray(3)) : new Uint8Array()); }
function audioFrame() { const b = new Uint8Array(417); b.set([255, 251, 144, 0]); return b; }
const apic = (image: Uint8Array, type = 3) => concat(Uint8Array.of(0), a('image/png\0'), Uint8Array.of(type, 0), image);

test('MP3 ID3v2.2/2.3/2.4 text encodings, ID3v1 fallback and MPEG frame duration', () => {
  for (const version of [2, 3, 4]) {
    const names = version === 2 ? ['TT2', 'TP1', 'TAL'] : ['TIT2', 'TPE1', 'TALB'];
    const frames = [frame(names[0], concat(Uint8Array.of(1), utf16('海风来信')), version), frame(names[1], concat(Uint8Array.of(0), a('Caf\xe9')), version), frame(names[2], concat(Uint8Array.of(3), u('慢下来')), version)];
    const result = readAudioMetadata(concat(tag(frames, version), audioFrame(), audioFrame()));
    assert.equal(result.format, 'MP3'); assert.equal(result.title, '海风来信'); assert.equal(result.artist, 'Café'); assert.equal(result.album, '慢下来');
    assert.ok(Math.abs(result.duration! - 2304 / 44100) < 1e-10);
  }
  const v1 = new Uint8Array(128); v1.set(a('TAG')); v1.set(a('Legacy title'), 3); v1.set(a('Legacy singer'), 33); v1.set(a('Legacy album'), 63);
  const fallback = readAudioMetadata(concat(audioFrame(), audioFrame(), v1));
  assert.equal(fallback.title, 'Legacy title'); assert.equal(fallback.artist, 'Legacy singer'); assert.equal(fallback.album, 'Legacy album');
  const priority = readAudioMetadata(concat(tag([frame('TIT2', concat(Uint8Array.of(3), u('新版标题')))]), audioFrame(), audioFrame(), v1));
  assert.equal(priority.title, '新版标题'); assert.equal(priority.artist, 'Legacy singer');
});

test('ID3 extended headers, unsynchronisation, attached picture preference and appended v2.4 footer', () => {
  const ext3 = concat(n32(6), new Uint8Array(6));
  const v3 = readAudioMetadata(tag([frame('TIT2', concat(Uint8Array.of(1), utf16('大海', false)))], 3, 64, ext3));
  assert.equal(v3.title, '大海');
  const ext4 = concat(synchsafe(6), Uint8Array.of(1, 0));
  assert.equal(readAudioMetadata(tag([frame('TIT2', concat(Uint8Array.of(2), utf16('海岸', false, false)), 4)], 4, 64, ext4)).title, '海岸');
  const raw = concat(Uint8Array.of(0), a('ÿà'));
  const original = frame('TIT2', raw);
  const expanded = concat(original.subarray(0, 12), Uint8Array.of(0), original.subarray(12));
  const unsynced = concat(a('ID3'), Uint8Array.of(3, 0, 128), synchsafe(expanded.length), expanded);
  assert.equal(readAudioMetadata(unsynced).title, 'ÿà');
  const pictures = readAudioMetadata(tag([frame('APIC', apic(png, 4)), frame('APIC', apic(jpeg, 3))]));
  assert.equal(pictures.artwork!.mimeType, 'image/jpeg'); assert.deepEqual(pictures.artwork!.data, jpeg);
  const pic22 = readAudioMetadata(tag([frame('PIC', concat(Uint8Array.of(0), a('PNG'), Uint8Array.of(3, 0), png), 2)], 2));
  assert.equal(pic22.artwork!.mimeType, 'image/png');
  const appended = readAudioMetadata(concat(audioFrame(), audioFrame(), tag([frame('TIT2', concat(Uint8Array.of(3), u('尾部标签')), 4)], 4, 16)));
  assert.equal(appended.title, '尾部标签'); assert.ok(Math.abs(appended.duration! - 2304 / 44100) < 1e-10);
});

test('Xing/VBRI duration takes precedence over TLEN; invalid and huge image frames do not discard text', () => {
  const first = audioFrame(); first.set(a('Xing'), 36); first.set(n32(1), 40); first.set(n32(1000), 44);
  const result = readAudioMetadata(concat(tag([frame('TLEN', concat(Uint8Array.of(0), a('999999')))]), first, audioFrame()));
  assert.ok(Math.abs(result.duration! - 1000 * 1152 / 44100) < 1e-10);
  const vbri = audioFrame(); vbri.set(a('VBRI'), 36); vbri.set(n32(900), 50);
  assert.ok(Math.abs(readAudioMetadata(concat(vbri, audioFrame())).duration! - 900 * 1152 / 44100) < 1e-10);
  const enormous = new Uint8Array(2 * 1024 * 1024 + 1); enormous.set(png);
  const huge = readAudioMetadata(tag([frame('APIC', apic(enormous)), frame('TIT2', concat(Uint8Array.of(3), u('保留标题')))]));
  assert.equal(huge.title, '保留标题'); assert.equal(huge.artwork, undefined); assert.ok(huge.warnings.some(w => w.includes('2 MiB')));
  const bad = readAudioMetadata(tag([frame('APIC', apic(a('<svg/>'))), frame('TIT2', concat(Uint8Array.of(3), u('仍然存在')))]));
  assert.equal(bad.title, '仍然存在'); assert.equal(bad.artwork, undefined);
});

const flacBlock = (type: number, data: Uint8Array, last = false) => concat(Uint8Array.of(type | (last ? 128 : 0), data.length >>> 16 & 255, data.length >>> 8 & 255, data.length & 255), data);
function commentPacket(values: string[]) { const vendor = u('音心乐测试'); return concat(n32(vendor.length, true), vendor, n32(values.length, true), ...values.map(value => { const b = u(value); return concat(n32(b.length, true), b); })); }
function pictureBlock(image = png) { return concat(n32(3), n32(9), a('image/png'), n32(0), n32(1), n32(1), n32(24), n32(0), n32(image.length), image); }
function streamInfo(rate = 48000, samples = 48000 * 123) {
  const b = new Uint8Array(34); b[10] = rate >>> 12; b[11] = rate >>> 4 & 255; b[12] = (rate & 15) << 4 | 2;
  b[13] = 0xf0 | Math.floor(samples / 4294967296); b.set(n32(samples % 4294967296), 14); return b;
}
test('FLAC STREAMINFO 36-bit samples, UTF-8 Vorbis comments and PICTURE blocks', () => {
  const samples = 2 ** 34 + 48000;
  const result = readAudioMetadata(concat(a('fLaC'), flacBlock(0, streamInfo(48000, samples)), flacBlock(4, commentPacket(['TITLE=远山', 'ARTIST=甲', 'ARTIST=乙', 'ALBUM=自然之间'])), flacBlock(6, pictureBlock(), true)));
  assert.equal(result.format, 'FLAC'); assert.equal(result.title, '远山'); assert.equal(result.artist, '甲 / 乙'); assert.equal(result.album, '自然之间'); assert.equal(result.duration, samples / 48000); assert.equal(result.artwork!.mimeType, 'image/png');
  const encoded = Buffer.from(pictureBlock()).toString('base64');
  assert.equal(readAudioMetadata(concat(a('fLaC'), flacBlock(4, commentPacket([`METADATA_BLOCK_PICTURE=${encoded}`]), true))).artwork!.mimeType, 'image/png');
  const unspecified = readAudioMetadata(concat(a('fLaC'), flacBlock(0, streamInfo(48000, 0), true)));
  assert.equal(unspecified.duration, undefined); assert.ok(unspecified.warnings.length);
});

const wavChunk = (name: string, data: Uint8Array, big = false) => concat(a(name), n32(data.length, !big), data, data.length & 1 ? Uint8Array.of(0) : new Uint8Array());
function wavFile(chunks: Uint8Array[], big = false) { const body = concat(a('WAVE'), ...chunks); return concat(a(big ? 'RIFX' : 'RIFF'), n32(body.length, !big), body); }
function pcmFmt(rate = 48000, big = false) { return concat(n16(1, !big), n16(2, !big), n32(rate, !big), n32(rate * 4, !big), n16(4, !big), n16(16, !big)); }
test('WAV INFO padding, PCM duration, RIFX byte order and embedded ID3', () => {
  const info = concat(a('INFO'), wavChunk('INAM', u('日光\0')), wavChunk('IART', a('Caf\xe9\0')), wavChunk('IPRD', u('午后\0')));
  const result = readAudioMetadata(wavFile([wavChunk('JUNK', a('odd')), wavChunk('fmt ', pcmFmt()), wavChunk('LIST', info), wavChunk('data', new Uint8Array(48000 * 4 * 2))]));
  assert.equal(result.format, 'WAV'); assert.equal(result.title, '日光'); assert.equal(result.artist, 'Café'); assert.equal(result.album, '午后'); assert.equal(result.duration, 2);
  assert.equal(readAudioMetadata(wavFile([wavChunk('fmt ', pcmFmt(32000, true), true), wavChunk('data', new Uint8Array(32000 * 4), true)], true)).duration, 1);
  const nested = readAudioMetadata(wavFile([wavChunk('fmt ', pcmFmt()), wavChunk('data', new Uint8Array(192000)), wavChunk('id3 ', tag([frame('TIT2', concat(Uint8Array.of(3), u('WAV里的ID3')))]))]));
  assert.equal(nested.format, 'WAV'); assert.equal(nested.title, 'WAV里的ID3'); assert.equal(nested.duration, 1);
  const real = readAudioMetadata(new Uint8Array(readFileSync(new URL('../../assets/audio/coast.wav', import.meta.url))));
  assert.equal(real.format, 'WAV'); assert.equal(real.duration, 48);
});

test('RF64 ds64 and compressed WAV fact sample counts are bounded and recognized', () => {
  const data = new Uint8Array(48000 * 4), fmt = wavChunk('fmt ', pcmFmt());
  const ds = wavChunk('ds64', concat(n64(12 + 36 + fmt.length + 8 + data.length - 8, true), n64(data.length, true), n64(48000, true), n32(0, true)));
  const rf64 = concat(a('RF64'), n32(0xffffffff, true), a('WAVE'), ds, fmt, a('data'), n32(0xffffffff, true), data);
  assert.equal(readAudioMetadata(rf64).duration, 1);
  const compressedFmt = pcmFmt(); compressedFmt[0] = 17;
  const fact = readAudioMetadata(wavFile([wavChunk('fmt ', compressedFmt), wavChunk('fact', n32(96000, true)), wavChunk('data', new Uint8Array(100))]));
  assert.equal(fact.duration, 2);
});

const atom = (name: string, data: Uint8Array, extended = false) => extended ? concat(n32(1), a(name), n64(data.length + 16), data) : concat(n32(data.length + 8), a(name), data);
const item = (name: string, value: Uint8Array, encoding = 1) => atom(name, atom('data', concat(n32(encoding), n32(0), value)));
function mdhd(rate: number, ticks: number, version = 0) { return atom('mdhd', version ? concat(Uint8Array.of(1, 0, 0, 0), new Uint8Array(16), n32(rate), n64(ticks), new Uint8Array(4)) : concat(new Uint8Array(12), n32(rate), n32(ticks), new Uint8Array(4))); }
const track = (kind: string, duration: number, version = 0) => atom('trak', atom('mdia', concat(mdhd(48000, 48000 * duration, version), atom('hdlr', concat(new Uint8Array(8), a(kind), new Uint8Array(12))))));
test('M4A/MP4 ilst UTF-8/UTF-16 tags, cover data, audio mdhd v0/v1 and moov after mdat', () => {
  const ilst = atom('ilst', concat(item('©nam', u('海风来信')), item('©ART', u('音心乐')), item('©alb', utf16('慢下来', false, false), 2), item('covr', png, 14)));
  const result = readAudioMetadata(concat(atom('ftyp', concat(a('M4A '), n32(0), a('isom'))), atom('mdat', new Uint8Array(9 * 1024 * 1024), true), atom('moov', concat(track('vide', 999), track('soun', 123, 1), atom('udta', atom('meta', concat(new Uint8Array(4), ilst)))))));
  assert.equal(result.format, 'M4A'); assert.equal(result.title, '海风来信'); assert.equal(result.artist, '音心乐'); assert.equal(result.album, '慢下来'); assert.equal(result.duration, 123); assert.equal(result.artwork!.mimeType, 'image/png');
  const fallback = readAudioMetadata(concat(atom('ftyp', concat(a('isom'), n32(0))), atom('moov', concat(track('soun', 5), atom('udta', atom('meta', concat(new Uint8Array(4), atom('ilst', item('aART', u('专辑艺人'))))))))));
  assert.equal(fallback.format, 'MP4'); assert.equal(fallback.duration, 5); assert.equal(fallback.artist, '专辑艺人');
});

let sequence = 0;
function oggPage(data: Uint8Array, serial: number, granule: number, flags = 0, lacing?: number[]) {
  const segments = lacing ?? [...Array(Math.floor(data.length / 255)).fill(255), data.length % 255];
  const page = concat(a('OggS'), Uint8Array.of(0, flags), n64(granule, true), n32(serial, true), n32(sequence++, true), n32(0), Uint8Array.of(segments.length), Uint8Array.from(segments), data);
  // Ogg CRC is included so these page/container fixtures also satisfy the framing specification.
  let crc = 0; for (const byte of page) { crc ^= byte << 24; for (let bit = 0; bit < 8; bit++) crc = crc & 0x80000000 ? crc << 1 ^ 0x04c11db7 : crc << 1; }
  page.set(n32(crc >>> 0, true), 22); return page;
}
const opusHead = (preSkip = 312) => concat(a('OpusHead'), Uint8Array.of(1, 2), n16(preSkip, true), n32(48000, true), n16(0, true), Uint8Array.of(0));
function vorbisHead(rate = 44100) { return concat(Uint8Array.of(1), a('vorbis'), n32(0, true), Uint8Array.of(2), n32(rate, true), new Uint8Array(12), Uint8Array.of(0xb8, 1)); }
test('Ogg Vorbis and Opus comments/granules, continuation packets and chained streams', () => {
  const vorbis = readAudioMetadata(concat(oggPage(vorbisHead(), 1, 0, 2), oggPage(concat(Uint8Array.of(3), a('vorbis'), commentPacket(['TITLE=树林', 'ARTIST=音心乐', 'ALBUM=自然之间'])), 1, 0), oggPage(Uint8Array.of(0), 1, 44100 * 90, 4)));
  assert.equal(vorbis.format, 'Ogg Vorbis'); assert.equal(vorbis.duration, 90); assert.equal(vorbis.title, '树林'); assert.equal(vorbis.album, '自然之间');
  const packet = concat(a('OpusTags'), commentPacket(['TITLE=晚安', 'ARTIST=夜色', 'COMMENT=' + 'x'.repeat(300), 'COVERART=' + Buffer.from(png).toString('base64')]));
  const opus = readAudioMetadata(concat(oggPage(opusHead(), 2, 0, 2), oggPage(packet.subarray(0, 255), 2, 0, 0, [255]), oggPage(packet.subarray(255), 2, 0, 1), oggPage(Uint8Array.of(0), 2, 48000 * 4 + 312, 4)));
  assert.equal(opus.format, 'Opus'); assert.equal(opus.duration, 4); assert.equal(opus.title, '晚安'); assert.equal(opus.artwork!.mimeType, 'image/png');
  const chained = readAudioMetadata(concat(oggPage(opusHead(0), 3, 0, 2), oggPage(Uint8Array.of(0), 3, 48000 * 2, 4), oggPage(opusHead(0), 4, 0, 2), oggPage(Uint8Array.of(0), 4, 48000 * 3, 4)));
  assert.equal(chained.duration, 5);
});

test('Ogg tail duration is read even when the prefix page budget is exhausted', () => {
  const pages = [oggPage(opusHead(0), 9, 0, 2), oggPage(concat(a('OpusTags'), commentPacket(['TITLE=很多页'])), 9, 0)];
  for (let i = 1; i <= 4500; i++) pages.push(oggPage(Uint8Array.of(0), 9, i * 960, i === 4500 ? 4 : 0));
  const result = readAudioMetadata(concat(...pages));
  assert.equal(result.title, '很多页'); assert.equal(result.duration, 90); assert.ok(result.warnings.some(w => w.includes('首尾')));
});

test('Ogg tail scanning preserves tags continued across pages in a new chained stream', () => {
  const pages = [oggPage(opusHead(0), 19, 0, 2)];
  for (let i = 1; i <= 4200; i++) pages.push(oggPage(Uint8Array.of(0), 19, i * 960, i === 4200 ? 4 : 0));
  const packet = concat(a('OpusTags'), commentPacket(['COMMENT=' + 'x'.repeat(300), 'TITLE=尾部新音轨']));
  pages.push(oggPage(opusHead(0), 20, 0, 2), oggPage(packet.subarray(0, 255), 20, 0, 0, [255]), oggPage(packet.subarray(255), 20, 0, 1), oggPage(Uint8Array.of(0), 20, 48000 * 2, 4));
  const result = readAudioMetadata(concat(...pages));
  assert.equal(result.title, '尾部新音轨'); assert.equal(result.duration, 86);
});

test('hostile sizes, truncation, unknown encodings and random byte fixtures never throw or return invalid durations', () => {
  const fixtures = [new Uint8Array(), a('not audio'), concat(a('ID3'), Uint8Array.of(4, 0, 0, 255, 255, 255, 255)), concat(a('fLaC'), Uint8Array.of(132, 255, 255, 255)), concat(n32(1), a('moov'), new Uint8Array(8).fill(255)), wavFile([concat(a('LIST'), n32(0xffffffff, true), a('INFO'))]), concat(a('OggS'), new Uint8Array(22), Uint8Array.of(255))];
  for (let i = 0; i < 100; i++) { const bytes = new Uint8Array(i * 17); for (let j = 0; j < bytes.length; j++) bytes[j] = (i * 37 + j * 71) & 255; fixtures.push(bytes); }
  for (const bytes of fixtures) {
    const metadata = readAudioMetadata(bytes); assert.ok(Array.isArray(metadata.warnings));
    if (metadata.duration !== undefined) assert.ok(Number.isFinite(metadata.duration) && metadata.duration >= 0);
    for (const key of ['title', 'artist', 'album'] as const) if (metadata[key]) assert.ok(metadata[key]!.length <= 512);
    if (metadata.artwork) assert.ok(metadata.artwork.data.length <= 2 * 1024 * 1024);
  }
  let nested = atom('ilst', item('©nam', u('too deep'))); for (let i = 0; i < 20; i++) nested = atom('moov', nested);
  assert.ok(readAudioMetadata(nested).warnings.some(w => w.includes('嵌套')));
  assert.equal(readAudioMetadata(tag([frame('TIT2', concat(Uint8Array.of(3), u('长'.repeat(2000))))])).title!.length, 512);
  const encrypted = readAudioMetadata(tag([frame('TIT2', concat(Uint8Array.of(3), u('加密帧')), 4, 4), frame('TALB', concat(Uint8Array.of(3), u('其他标签')), 4)], 4));
  assert.equal(encrypted.title, undefined); assert.equal(encrypted.album, '其他标签');
});


test('ID3v2.4 frame unsynchronisation precedes grouping/DLI stripping; Unicode truncation never cuts a surrogate pair', () => {
  const encoded = concat(Uint8Array.of(3), u('分组文本'));
  const raw = concat(Uint8Array.of(255), synchsafe(encoded.length), encoded);
  const unsynced = concat(raw.subarray(0, 1), Uint8Array.of(0), raw.subarray(1));
  const parsed = readAudioMetadata(tag([frame('TIT2', unsynced, 4, 0x43)], 4));
  assert.equal(parsed.title, '分组文本');
  const unicode = readAudioMetadata(tag([frame('TIT2', concat(Uint8Array.of(1), utf16('x'.repeat(511) + '🎵')))]));
  assert.equal(unicode.title, 'x'.repeat(511));
  assert.equal(readAudioMetadata(tag([frame('TIT2', concat(Uint8Array.of(3), u('Hello 🎵')))])).title, 'Hello 🎵');
});

test('image signatures and dimensions exclude disguised files and image bombs, while WEBP is recognized', () => {
  const webp = concat(a('RIFF'), n32(22, true), a('WEBP'), a('VP8X'), n32(10, true), new Uint8Array(10));
  const parsed = readAudioMetadata(tag([frame('APIC', apic(webp))]));
  assert.equal(parsed.artwork!.mimeType, 'image/webp');
  const mutated = png.slice(); mutated.set(n32(200000), 16);
  assert.equal(readAudioMetadata(tag([frame('APIC', apic(mutated))])).artwork, undefined);
  const disguised = png.slice(); disguised[7] = 0;
  assert.equal(readAudioMetadata(tag([frame('APIC', apic(disguised))])).artwork, undefined);
  const copied = readAudioMetadata(tag([frame('APIC', apic(png))])).artwork!.data;
  assert.notEqual(copied, png);
});

test('a track-level metadata handler does not hide audio timing, and 64-bit mdhd permits the 32-bit sentinel value', () => {
  const audio = atom('trak', concat(atom('mdia', concat(mdhd(48000, 0xffffffff, 1), atom('hdlr', concat(new Uint8Array(8), a('soun'))))), atom('udta', atom('meta', concat(new Uint8Array(4), atom('hdlr', concat(new Uint8Array(8), a('mdir'))))))));
  const parsed = readAudioMetadata(concat(atom('ftyp', concat(a('M4A '), n32(0))), atom('moov', audio)));
  assert.equal(parsed.duration, 0xffffffff / 48000);
});
