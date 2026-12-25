import type { api, FileAnswer, Paper } from '@zaki/contracts';
import { call } from '../api.js';
import { desktop, isDesktop } from './desktop.js';

type Print = (typeof api.prints)[keyof typeof api.prints];

export interface PrintJob {
  readonly id: string;
  readonly paper: Paper;
  /** Language of the labels on the paper, which is often not that of the screen. */
  readonly locale: 'fr' | 'ar';
  readonly copies?: number;
  /** After a cash payment, when a drawer is plugged into the ticket printer. */
  readonly opensDrawer?: boolean;
  /** A statement's period. */
  readonly period?: { readonly from: string; readonly to: string };
}

/** ESC p: the pulse that opens a drawer. */
const DRAWER = Uint8Array.of(0x1b, 0x70, 0, 25, 250);

/**
 * Prints a document from its address in `api.prints`. In the desktop application it goes to the
 * printer of this desk without a question; in a browser, to the browser's own dialog.
 */
export async function printDocument(endpoint: Print, job: PrintJob): Promise<void> {
  const { id, paper, locale, copies = 1, opensDrawer = false, period } = job;
  const ask = (format: 'pdf' | 'html' | 'escpos'): Promise<FileAnswer> => {
    const body = { paper, locale, format, channel: 'PRINTER' as const, ...period };
    // Every address takes the same request. Only the statement also wants its period.
    return call(endpoint as typeof api.prints.salesDocument, { params: { id }, body });
  };
  if (!isDesktop()) {
    const { bytes } = await ask('html');
    const { printPage } = await import('@zaki/print/thermal');
    await printPage(new TextDecoder().decode(bytes));
    return;
  }
  if (paper === 'A4' || paper === 'A5') {
    await desktop.printPages((await ask('pdf')).bytes, copies);
    return;
  }
  const { bytes } = await ask('escpos');
  for (let copy = 0; copy < copies; copy += 1) await desktop.printTicket(bytes);
  if (opensDrawer && (await desktop.about()).devices.ticketPrinter?.drawer) {
    await desktop.printTicket(DRAWER);
  }
}
