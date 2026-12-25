import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { announceScan } from '@zaki/ui';
import { api } from '@zaki/contracts';
import { printDocument } from '../src/desk/print.js';
import { open } from './helpers.js';

describe('a customer’s own server', () => {
  it('asks for its code before anybody signs in, and follows the activation', async () => {
    const { requests } = open('/?server=new');
    const code = await screen.findByLabelText('Code d’activation');
    await userEvent.type(code, '7k2m90qx4btvr3hf');
    expect(code).toHaveProperty('value', '7K2M-90QX-4BTV-R3HF');
    await userEvent.click(screen.getByRole('button', { name: 'Activer' }));
    expect(await screen.findByText('Activation en cours')).toBeTruthy();
    expect(requests.some(({ url }) => url.endsWith('/installation/activate'))).toBe(true);
  });

  it('says why a code is refused', async () => {
    open('/?server=new');
    await userEvent.type(await screen.findByLabelText('Code d’activation'), '0000000000000000');
    await userEvent.click(screen.getByRole('button', { name: 'Activer' }));
    expect((await screen.findByRole('alert')).textContent).toContain('code');
  });

  it('knows its company, so nobody types the code of the company', async () => {
    open('/?server=ready', (state) => {
      state.me = null;
    });
    expect(await screen.findByText('Tell Négoce')).toBeTruthy();
    expect(screen.queryByLabelText('Code entreprise')).toBeNull();
  });

  it('shows whether the cloud is up to date, and nothing for a cloud customer', async () => {
    open('/?server=offline');
    await userEvent.click(await screen.findByRole('button', { name: 'Sans Internet' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('128')).toBeTruthy();
  });
});

describe('in the desktop application', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const asDesktop = () => {
    const calls: { command: string; input: unknown; headers: unknown }[] = [];
    const devices = {
      ticketPrinter: { kind: 'system', name: 'XP-80', paper: 'THERMAL_80', drawer: true },
      pagePrinter: null,
      scanner: { kind: 'automatic' },
    };
    vi.stubGlobal('__TAURI_INTERNALS__', {
      invoke: async (command: string, input: unknown, options?: { headers?: unknown }) => {
        calls.push({ command, input, headers: options?.headers });
        if (command === 'about') return { version: '1.0.0', server: 'https://zaki', devices };
        return command === 'printers' ? [{ name: 'XP-80', isDefault: false }] : [];
      },
    });
    return calls;
  };
  const answerWith = (bytes: string) => {
    const asked: unknown[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      asked.push(JSON.parse(String(init.body)));
      return new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } });
    });
    return asked;
  };
  const job = { id: '01940000-0000-7000-8000-000000000001', locale: 'fr' } as const;

  it('sends a ticket to its printer without a dialog, then opens the drawer', async () => {
    const calls = asDesktop();
    const asked = answerWith('ticket');
    await printDocument(api.prints.payment, { ...job, paper: 'THERMAL_80', opensDrawer: true });
    expect(asked).toMatchObject([{ format: 'escpos', paper: 'THERMAL_80', channel: 'PRINTER' }]);
    expect(calls.map(({ command }) => command)).toEqual(['print_ticket', 'about', 'print_ticket']);
    expect(new TextDecoder().decode(calls[0]?.input as Uint8Array)).toBe('ticket');
  });

  it('sends an invoice as a PDF, counted once however many copies', async () => {
    const calls = asDesktop();
    const asked = answerWith('%PDF-1.7');
    await printDocument(api.prints.salesDocument, { ...job, paper: 'A4', copies: 3 });
    expect(asked).toMatchObject([{ format: 'pdf' }]);
    expect(calls).toMatchObject([{ command: 'print_pages', headers: { copies: '3' } }]);
  });

  it('chooses the printers of the desk, and hears a scanner that does not type', async () => {
    const calls = asDesktop();
    open('/settings/workstation');
    const printer = await screen.findByLabelText('Factures et bons, A4');
    await userEvent.selectOptions(printer, 'XP-80');
    await waitFor(() => {
      expect(calls.find(({ command }) => command === 'save_devices')?.input).toMatchObject({
        devices: { pagePrinter: 'XP-80' },
      });
    });
    announceScan('6130234001234');
    expect(await screen.findByText('6130234001234')).toBeTruthy();
  });
});
