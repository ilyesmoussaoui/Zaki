import { type Paper, THERMAL_DOTS } from '../kinds.js';

export type ThermalPaper = Extract<Paper, 'THERMAL_80' | 'THERMAL_58'>;

/** RGBA pixels, row by row: a browser's `ImageData` or a decoded PNG. */
export interface TicketImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

export interface EscPosOptions {
  /** Blank dots after the ticket, so that the cutter does not cross the last line. */
  readonly feedDots?: number;
  readonly cut?: boolean;
  /** Pulse on the cash drawer connector. Only for a cash sale. */
  readonly openDrawer?: boolean;
}

const ESC = 0x1b;
const GS = 0x1d;
/** Cheap printers have a small buffer and print garbage past it. */
const BAND_ROWS = 128;
/** Luminance below which a dot burns. Keeps thin Arabic strokes, drops the soft edges. */
const DARK = 160;

const isDark = (data: TicketImage['data'], offset: number): boolean => {
  const alpha = (data[offset + 3] ?? 0) / 255;
  const channel = (index: number) => (data[offset + index] ?? 255) * alpha + 255 * (1 - alpha);
  return 0.299 * channel(0) + 0.587 * channel(1) + 0.114 * channel(2) < DARK;
};

/**
 * Raster commands (GS v 0) for a ticket. Everything goes as an image: printers rarely shape
 * Arabic, and an image looks the same on every brand.
 */
export function encodeEscPos(image: TicketImage, options: EscPosOptions = {}): Uint8Array {
  const { width, height, data } = image;
  if (data.length !== width * height * 4) throw new RangeError('Not an RGBA image');
  const { feedDots = 80, cut = true, openDrawer = false } = options;
  const rowBytes = Math.ceil(width / 8);

  const chunks: Uint8Array[] = [Uint8Array.of(ESC, 0x40)];
  for (let top = 0; top < height; top += BAND_ROWS) {
    const rows = Math.min(BAND_ROWS, height - top);
    const band = new Uint8Array(8 + rowBytes * rows);
    band.set([GS, 0x76, 0x30, 0, rowBytes & 0xff, rowBytes >> 8, rows & 0xff, rows >> 8]);
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (!isDark(data, ((top + y) * width + x) * 4)) continue;
        const index = 8 + y * rowBytes + (x >> 3);
        band[index] = (band[index] ?? 0) | (0x80 >> (x & 7));
      }
    }
    chunks.push(band);
  }
  for (let left = feedDots; left > 0; left -= 255) {
    chunks.push(Uint8Array.of(ESC, 0x4a, Math.min(left, 255)));
  }
  if (cut) chunks.push(Uint8Array.of(GS, 0x56, 1));
  if (openDrawer) chunks.push(Uint8Array.of(ESC, 0x70, 0, 25, 250));

  const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export const dotsOf = (paper: ThermalPaper): number => THERMAL_DOTS[paper];
