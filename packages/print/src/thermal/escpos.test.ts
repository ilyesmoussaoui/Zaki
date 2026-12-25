import { expect, it } from 'vitest';
import { encodeEscPos } from './escpos.js';

const image = (width: number, height: number, isBlack: (x: number, y: number) => boolean) => {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) if (isBlack(x, y)) data.set([0, 0, 0], (y * width + x) * 4);
  }
  return { width, height, data };
};

it('packs eight dots a byte, leftmost first', () => {
  const bytes = encodeEscPos(
    image(16, 2, (x, y) => (y === 0 ? x === 0 : x === 15)),
    { feedDots: 0, cut: false },
  );
  expect([...bytes]).toEqual([0x1b, 0x40, 0x1d, 0x76, 0x30, 0, 2, 0, 2, 0, 0x80, 0, 0, 0x01]);
});

it('sends a long ticket in bands, then feeds and cuts', () => {
  const bytes = encodeEscPos(
    image(576, 300, () => false),
    { feedDots: 300, openDrawer: true },
  );
  expect(bytes.length).toBe(2 + 3 * 8 + 72 * 300 + 6 + 3 + 5);
  expect([...bytes.slice(-14)]).toEqual([
    0x1b, 0x4a, 255, 0x1b, 0x4a, 45, 0x1d, 0x56, 1, 0x1b, 0x70, 0, 25, 250,
  ]);
});

it('treats a transparent pixel as paper', () => {
  const bytes = encodeEscPos(
    { width: 8, height: 1, data: new Uint8Array(32) },
    { feedDots: 0, cut: false },
  );
  expect(bytes.at(-1)).toBe(0);
});
