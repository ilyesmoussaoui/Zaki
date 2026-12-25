import arabic400 from '@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-400-normal.woff2?url';
import arabic600 from '@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-600-normal.woff2?url';
import figures400 from '@fontsource/ibm-plex-sans-condensed/files/ibm-plex-sans-condensed-latin-400-normal.woff2?url';
import figures600 from '@fontsource/ibm-plex-sans-condensed/files/ibm-plex-sans-condensed-latin-600-normal.woff2?url';
import latin400 from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2?url';
import latin600 from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2?url';
import { renderDocument, type CopyKind, type PrintSnapshotInput } from '@zaki/print';
import {
  embedFonts,
  encodeEscPos,
  printPage,
  ticketToImage,
  type ThermalPaper,
} from '@zaki/print/thermal';
import type { VanDatabase } from '../engine/index.js';
import { choosePrinter, knownPrinter, type Printer, type PrinterKind } from './transport.js';

export interface PrinterSettings {
  readonly kind: PrinterKind;
  readonly name: string;
  readonly paper: ThermalPaper;
  readonly locale: 'fr' | 'ar';
}

const KEY = 'zaki.van.printer';
export function printerSettings(): PrinterSettings {
  const standard: PrinterSettings = { kind: 'SYSTEM', name: '', paper: 'THERMAL_80', locale: 'fr' };
  try {
    return { ...standard, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as object) };
  } catch {
    return standard;
  }
}
export const savePrinter = (settings: PrinterSettings): void => {
  localStorage.setItem(KEY, JSON.stringify(settings));
};

let current: { readonly kind: PrinterKind; readonly printer: Printer } | null = null;

export async function pairPrinter(kind: 'SERIAL' | 'BLE'): Promise<string> {
  const printer = await choosePrinter(kind);
  current = { kind, printer };
  return printer.name;
}

let fonts: Promise<string> | null = null;
/** Read once, from files kept on the phone. */
export const ticketFonts = (): Promise<string> =>
  (fonts ??= embedFonts([
    { family: 'IBM Plex Sans', weight: 400, url: latin400 },
    { family: 'IBM Plex Sans', weight: 600, url: latin600 },
    { family: 'IBM Plex Sans Condensed', weight: 400, url: figures400 },
    { family: 'IBM Plex Sans Condensed', weight: 600, url: figures600 },
    { family: 'IBM Plex Sans Arabic', weight: 400, url: arabic400 },
    { family: 'IBM Plex Sans Arabic', weight: 600, url: arabic600 },
  ]).catch((error: unknown) => {
    fonts = null;
    throw error;
  }));

export async function ticketHtml(
  snapshot: PrintSnapshotInput,
  copy: CopyKind,
  settings: Pick<PrinterSettings, 'locale' | 'paper'> = printerSettings(),
): Promise<string> {
  const { locale, paper } = settings;
  return renderDocument(snapshot, { locale, paper, copy, fontCss: await ticketFonts() }).html;
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Prints lines of the journal, one after the other. The first print is the original; every
 * later one says DUPLICATA. A failure never touches the sale, which is already recorded.
 */
export function printEntries(db: VanDatabase, ids: readonly string[]): Promise<void> {
  const job = queue.then(async () => {
    const settings = printerSettings();
    for (const id of ids) {
      const row = await db.journal.get(id);
      if (!row || row.print === null) continue;
      const copy: CopyKind = row.printed === 0 ? 'ORIGINAL' : 'DUPLICATA';
      const html = await ticketHtml(row.print as PrintSnapshotInput, copy, settings);
      if (settings.kind === 'SYSTEM') {
        await printPage(html);
      } else {
        if (current?.kind !== settings.kind) {
          const printer = await knownPrinter(settings.kind, settings.name);
          current = printer && { kind: settings.kind, printer };
        }
        if (!current) throw new Error('No printer');
        const image = await ticketToImage(html, settings.paper);
        // Portable printers have no cutter: the paper is torn by hand.
        await current.printer.send(encodeEscPos(image, { cut: false, feedDots: 120 }));
      }
      await db.journal.update(id, { printed: row.printed + 1 });
    }
  });
  queue = job.catch(() => {
    current = null;
  });
  return job;
}
