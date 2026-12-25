import type { ThermalPaper } from '@zaki/print/thermal';
import { announceScan } from '@zaki/ui';

/**
 * This computer, when the page runs inside the desktop application. In a browser everything
 * here is absent, and callers fall back to what a browser can do.
 */
export type TicketTarget =
  | { readonly kind: 'system'; readonly name: string }
  | { readonly kind: 'network'; readonly host: string; readonly port: number };
export type TicketPrinter = TicketTarget & {
  readonly paper: ThermalPaper;
  /** A cash drawer is plugged into it. */
  readonly drawer: boolean;
};
export type ScannerChoice =
  | { readonly kind: 'automatic' }
  | { readonly kind: 'serial'; readonly port: string; readonly baud: number };
export interface Devices {
  readonly ticketPrinter: TicketPrinter | null;
  /** Null: the default printer of the system. */
  readonly pagePrinter: string | null;
  readonly scanner: ScannerChoice;
}
export interface About {
  readonly version: string;
  readonly server: string;
  readonly devices: Devices;
}
export interface SystemPrinter {
  readonly name: string;
  readonly isDefault: boolean;
}
export interface SerialPort {
  readonly name: string;
  readonly device: string | null;
}

export const isDesktop = (): boolean => '__TAURI_INTERNALS__' in globalThis;

/** What the desktop application refused, as a code of `desktopMessages`. */
export class DeskError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'DeskError';
  }
}

async function ask<T>(
  command: string,
  input?: Record<string, unknown> | Uint8Array,
  headers?: Record<string, string>,
): Promise<T> {
  // Loaded only here: a browser never downloads it.
  const { invoke } = await import('@tauri-apps/api/core');
  try {
    return await invoke<T>(command, input, headers ? { headers } : undefined);
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    throw new DeskError(typeof code === 'string' ? code : 'desktop.failed');
  }
}

export const desktop = {
  about: () => ask<About>('about'),
  forgetServer: () => ask<null>('forget_server'),
  printers: () => ask<readonly SystemPrinter[]>('printers'),
  serialPorts: () => ask<readonly SerialPort[]>('serial_ports'),
  saveDevices: (devices: Devices) => ask<null>('save_devices', { devices }),
  printTicket: (bytes: Uint8Array) => ask<null>('print_ticket', bytes),
  printPages: (pdf: Uint8Array, copies: number) =>
    ask<null>('print_pages', pdf, { copies: String(copies) }),
};

/** Scans read by the desktop application join those of a keyboard scanner. See `useScanner`. */
export async function hearDesktopScans(): Promise<void> {
  if (!isDesktop()) return;
  const { listen } = await import('@tauri-apps/api/event');
  await listen<string>('scan', ({ payload }) => {
    announceScan(payload);
  });
}
