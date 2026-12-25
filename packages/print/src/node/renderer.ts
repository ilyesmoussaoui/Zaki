import { PNG } from 'pngjs';
import { isThermal, type Paper, THERMAL_DOTS } from '../kinds.js';
import type { RenderedDocument } from '../render-document.js';
import type { TicketImage } from '../thermal/escpos.js';

/** The PDF service did not answer or refused the page. The HTML can still be printed. */
export class RendererError extends Error {
  override readonly name = 'RendererError';
}

export interface PdfRenderer {
  pdf(document: RenderedDocument): Promise<Uint8Array>;
  /** Thermal papers only: the ticket at one pixel per printed dot. */
  ticket(document: RenderedDocument): Promise<TicketImage>;
}

/** Roll width in millimetres. The print head leaves a margin on each side. */
const ROLL = {
  THERMAL_80: { width: 80, margin: 4 },
  THERMAL_58: { width: 58, margin: 5 },
} as const;
const PX_PER_MM = 96 / 25.4;

function pdfFields(paper: Paper): Record<string, string> {
  const common = { printBackground: 'true', nativeTaggedPdf: 'true', emulatedMediaType: 'print' };
  if (!isThermal(paper)) return { ...common, preferCssPageSize: 'true' };
  const { width, margin } = ROLL[paper];
  const scale = ((width - 2 * margin) * PX_PER_MM) / THERMAL_DOTS[paper];
  return {
    ...common,
    // One page as long as the ticket.
    singlePage: 'true',
    paperWidth: `${width.toString()}mm`,
    marginLeft: `${margin.toString()}mm`,
    marginRight: `${margin.toString()}mm`,
    marginTop: '2mm',
    marginBottom: '6mm',
    scale: scale.toFixed(4),
  };
}

/** Client of the `renderer` service in docker-compose.yml (Gotenberg 9). */
export function createPdfRenderer(options: {
  readonly url: string;
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
}): PdfRenderer {
  const call = options.fetch ?? fetch;
  const post = async (route: string, html: string, fields: Record<string, string>) => {
    const form = new FormData();
    form.set('files', new Blob([html], { type: 'text/html' }), 'index.html');
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    let response: Response;
    try {
      response = await call(new URL(route, options.url), {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
      });
    } catch (cause) {
      throw new RendererError('The PDF service did not answer', { cause });
    }
    if (!response.ok) {
      throw new RendererError(`The PDF service answered ${response.status.toString()}`);
    }
    return new Uint8Array(await response.arrayBuffer());
  };

  return {
    pdf: ({ html, paper }) => post('/forms/chromium/convert/html', html, pdfFields(paper)),
    async ticket({ html, paper }) {
      if (!isThermal(paper)) throw new TypeError(`${paper} is not a thermal paper`);
      const png = await post('/forms/chromium/screenshot/html', html, {
        format: 'png',
        width: THERMAL_DOTS[paper].toString(),
        height: '200',
        selector: 'body',
      });
      return PNG.sync.read(Buffer.from(png));
    },
  };
}
