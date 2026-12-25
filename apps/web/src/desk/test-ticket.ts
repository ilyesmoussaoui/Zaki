import type { ThermalPaper } from '@zaki/print/thermal';

/**
 * Both languages, the full width and a fine line: whoever sees this ticket knows whether the
 * paper, the cutter and the Arabic are right. Drawn here, so it works before any sale.
 */
export async function testTicket(paper: ThermalPaper): Promise<Uint8Array> {
  const { encodeEscPos, dotsOf } = await import('@zaki/print/thermal');
  const width = dotsOf(paper);
  const height = 250;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('No canvas on this device');
  const family = getComputedStyle(document.body).fontFamily;
  context.fillStyle = 'white';
  context.fillRect(0, 0, width, height);
  context.fillStyle = 'black';
  context.fillRect(0, 0, width, 6);
  context.textAlign = 'center';
  const write = (text: string, size: number, y: number, direction: 'ltr' | 'rtl' = 'ltr') => {
    context.direction = direction;
    context.font = `600 ${size.toString()}px ${family}`;
    context.fillText(text, width / 2, y);
  };
  write('Zaki', 56, 72);
  write('Ticket d’essai', 28, 118);
  write('تذكرة تجريبية', 32, 164, 'rtl');
  write('0123456789  1 250,00 DA', 24, 206);
  // One dot in two: a worn head or a wrong width shows here first.
  for (let x = 0; x < width; x += 2) context.fillRect(x, height - 16, 1, 16);
  return encodeEscPos(context.getImageData(0, 0, width, height));
}
