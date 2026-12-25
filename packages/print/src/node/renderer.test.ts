import { PNG } from 'pngjs';
import { expect, it } from 'vitest';
import type { RenderedDocument } from '../render-document.js';
import { createPdfRenderer, embeddedFontCss, RendererError } from './index.js';

const page = (paper: RenderedDocument['paper']): RenderedDocument => ({
  html: '<p>x</p>',
  title: 'x',
  paper,
  replacedTemplateBecause: null,
});
function fakeService(answer: Response) {
  const calls: { url: string; form: FormData }[] = [];
  const renderer = createPdfRenderer({
    url: 'http://renderer:3000',
    fetch: async (url, init) => {
      calls.push({ url: String(url), form: init?.body as FormData });
      return answer;
    },
  });
  return { calls, renderer };
}

it('asks for the size in the page, and for a tagged PDF', async () => {
  const { calls, renderer } = fakeService(new Response('%PDF'));
  expect(new TextDecoder().decode(await renderer.pdf(page('A4')))).toBe('%PDF');
  expect(calls[0]?.url).toBe('http://renderer:3000/forms/chromium/convert/html');
  const fields = Object.fromEntries(
    [...(calls[0]?.form ?? [])].filter(([name]) => name !== 'files'),
  );
  expect(fields).toMatchObject({
    preferCssPageSize: 'true',
    printBackground: 'true',
    nativeTaggedPdf: 'true',
  });
  expect((calls[0]?.form.get('files') as File).name).toBe('index.html');
});

it('makes one long page for a roll', async () => {
  const { calls, renderer } = fakeService(new Response('%PDF'));
  await renderer.pdf(page('THERMAL_80'));
  expect(calls[0]?.form.get('singlePage')).toBe('true');
  expect(calls[0]?.form.get('paperWidth')).toBe('80mm');
  // 72 mm of print head for 576 dots.
  expect(calls[0]?.form.get('scale')).toBe('0.4724');
});

it('reads a ticket back as pixels', async () => {
  const png = PNG.sync.write(new PNG({ width: 8, height: 2 }));
  const { calls, renderer } = fakeService(new Response(new Uint8Array(png)));
  const image = await renderer.ticket(page('THERMAL_58'));
  expect([image.width, image.height]).toEqual([8, 2]);
  expect(calls[0]?.form.get('width')).toBe('384');
});

it('reports a service that is down or refuses', async () => {
  const refused = fakeService(new Response('no', { status: 503 }));
  await expect(refused.renderer.pdf(page('A4'))).rejects.toThrow(RendererError);
  const down = createPdfRenderer({
    url: 'http://renderer',
    fetch: () => Promise.reject(new Error('down')),
  });
  await expect(down.pdf(page('A4'))).rejects.toThrow(RendererError);
});

it('embeds nine fonts and refers to no address', () => {
  const css = embeddedFontCss();
  expect(css.match(/@font-face/g)).toHaveLength(9);
  expect(css).not.toMatch(/url\((?!data:)/);
});
