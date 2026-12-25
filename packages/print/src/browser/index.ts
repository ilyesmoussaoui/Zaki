import { dotsOf, type ThermalPaper, type TicketImage } from '../thermal/escpos.js';

/** Lays the ticket out in a frame that cannot run scripts, and reads its height. */
async function measure(html: string, width: number): Promise<number> {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = `position:fixed;inset-inline-start:-10000px;top:0;border:0;width:${width.toString()}px;height:10px`;
  frame.srcdoc = html;
  try {
    await new Promise((resolve, reject) => {
      frame.addEventListener('load', resolve, { once: true });
      frame.addEventListener('error', reject, { once: true });
      document.body.append(frame);
    });
    const page = frame.contentDocument;
    if (!page) throw new Error('The ticket did not load');
    await page.fonts.ready;
    return Math.ceil(page.body.getBoundingClientRect().height);
  } finally {
    frame.remove();
  }
}

/**
 * Draws a ticket made by `renderDocument` without any server, for the van and the counter.
 * The page travels inside an SVG, which loads nothing: its fonts must be embedded already.
 */
export async function ticketToImage(html: string, paper: ThermalPaper): Promise<TicketImage> {
  const width = dotsOf(paper);
  const height = await measure(html, width);
  const page = new DOMParser().parseFromString(html, 'text/html');
  const root = page.createElement('div');
  root.lang = page.documentElement.lang;
  root.dir = page.documentElement.dir;
  root.append(...page.head.querySelectorAll('style'), page.body);
  // An HTML <body> inside a <div> keeps its element name, so the ticket's own CSS applies.
  const content = new XMLSerializer().serializeToString(root);
  const size = `width="${width.toString()}" height="${height.toString()}"`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" ${size}><foreignObject ${size}>${content}</foreignObject></svg>`;

  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('No canvas on this device');
  context.fillStyle = 'white';
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, width, height);
}

/** Turns the app's own font files into the `fontCss` that `renderDocument` embeds. */
export async function embedFonts(
  faces: readonly { family: string; weight: 400 | 600 | 700; url: string }[],
): Promise<string> {
  const rules = await Promise.all(
    faces.map(async ({ family, weight, url }) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Font ${family} ${weight.toString()} did not load`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return `@font-face{font-family:"${family}";font-weight:${weight.toString()};src:url(data:font/woff2;base64,${btoa(binary)}) format("woff2")}`;
    }),
  );
  return rules.join('\n');
}

/**
 * Prints a page from `renderDocument` through the browser's own dialog. The frame runs no
 * script; `allow-modals` is what lets the dialog open.
 */
export async function printPage(html: string): Promise<void> {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText =
    'position:fixed;inset-inline-start:-10000px;top:0;border:0;width:210mm;height:297mm';
  frame.srcdoc = html;
  await new Promise((resolve) => {
    frame.addEventListener('load', resolve, { once: true });
    document.body.append(frame);
  });
  const view = frame.contentWindow;
  if (!view) throw new Error('The page did not load');
  await view.document.fonts.ready;
  // Kept until the dialog closes: removing it earlier prints a blank page.
  view.addEventListener('afterprint', () => frame.remove(), { once: true });
  view.focus();
  view.print();
}
