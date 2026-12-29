import { BarcodeFormat, BinaryBitmap, HybridBinarizer, MultiFormatReader, RGBLuminanceSource } from '@zxing/library';
import bwipjs from 'bwip-js/node';
import { expect, test } from 'vitest';
import { inflateSync } from 'node:zlib';

/** Minimal decoder for the 8-bit PNGs bwip-js writes, to greyscale. */
function grey(png: Buffer) {
  let at = 8, width = 0, height = 0, type = 0, depth = 0;
  const idat: Buffer[] = [];
  let palette = Buffer.alloc(0);
  while (at < png.length) {
    const len = png.readUInt32BE(at);
    const name = png.toString('latin1', at + 4, at + 8);
    const data = png.subarray(at + 8, at + 8 + len);
    if (name === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9]; }
    if (name === 'PLTE') palette = Buffer.from(data);
    if (name === 'IDAT') idat.push(data);
    at += 12 + len;
  }
  const channels = { 0: 1, 2: 3, 3: 1, 6: 4 }[type]!;
  const bpp = Math.max(1, (channels * depth) >> 3);
  const stride = Math.ceil((width * channels * depth) / 8);
  const raw = inflateSync(Buffer.concat(idat));
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? rows[y * stride + x - bpp] : 0;
      const b = y ? rows[(y - 1) * stride + x] : 0;
      const c = y && x >= bpp ? rows[(y - 1) * stride + x - bpp] : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      rows[y * stride + x] = raw[y * (stride + 1) + 1 + x] + [0, a, b, (a + b) >> 1, paeth][filter];
    }
  }
  const out = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (depth === 8) out[y * width + x] = rows[y * stride + x * channels];
    else {
      const v = (rows[y * stride + ((x * depth) >> 3)] >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1);
      out[y * width + x] = type === 3 ? palette[v * 3] : (v * 255) / ((1 << depth) - 1);
    }
  }
  return new RGBLuminanceSource(out, width, height);
}

test('Code 128 receipt barcode decodes offline to exactly the record code', async () => {
  const code = 'GS0A1B2C3D4E';
  const png = await bwipjs.toBuffer({ bcid: 'code128', text: code, scale: 3, height: 12, includetext: true, padding: 10, backgroundcolor: 'FFFFFF' });
  const reader = new MultiFormatReader();
  reader.setHints(new Map());
  const result = reader.decode(new BinaryBitmap(new HybridBinarizer(grey(png))));
  expect(result.getText()).toBe(code);
  expect(result.getBarcodeFormat()).toBe(BarcodeFormat.CODE_128);
});
