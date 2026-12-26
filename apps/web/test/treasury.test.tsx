import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PURCHASES } from '../mock/purchasing.js';
import { compare } from '../src/decimal.js';
import { open } from './helpers.js';

const cashier = () => userEvent.setup({ delay: 20 });

describe('a payment', () => {
  it('takes the client, the money and the stamp duty without a mouse', async () => {
    const user = cashier();
    open('/treasury/payments/new');
    await screen.findByRole('combobox', { name: /Nom, code/ });
    await user.keyboard('bab ezz');
    await screen.findByRole('option', { name: /Bab Ezzouar/ });
    await user.keyboard('{Enter}');
    await screen.findByText('FA-2026-000401'.replace('2026', String(new Date().getFullYear())));
    await user.keyboard('{F9}');
    expect(await screen.findByText('À remplir.')).toBeTruthy();
    await user.keyboard('10000');
    // The oldest invoice is settled first.
    await screen.findAllByText(/10\s000,00/);
    await user.keyboard('{F9}');
    await screen.findByText(/^RC-\d{4}-\d+$/);
    expect(window.location.pathname).toMatch(/\/treasury\/payments\/[0-9a-f-]+$/);
  });

  it('settles the invoice it was opened from, not the oldest one', async () => {
    const older = PURCHASES.find(
      (doc) =>
        doc.type === 'FACTURE_FOURNISSEUR' &&
        doc.status === 'VALIDATED' &&
        compare(doc.netPayable, doc.settledAmount) > 0,
    );
    if (!older) throw new Error('The sample needs an open supplier invoice.');
    const asked = {
      ...older,
      id: '01940000-0000-7000-9000-00000000f10a',
      number: 'FF-TEST-F10',
      dueDate: '2099-01-01',
    };
    PURCHASES.push(asked);
    const user = cashier();
    open(`/purchases/invoices/${asked.id}`);
    await screen.findAllByText(asked.number);
    await user.keyboard('{F10}');
    await waitFor(() => {
      expect(screen.getByRole('radio', { name: 'Au choix' })).toHaveProperty('checked', true);
    });
    const settled = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((row) => [row.textContent.includes(asked.number), /–$/.test(row.textContent)]);
    expect(settled().filter(([isAsked, isEmpty]) => isAsked === isEmpty)).toEqual([]);
    expect(settled()[0]?.[0]).toBe(true);
    // A part payment stays on that invoice.
    await user.type(screen.getByLabelText('Montant'), '1000');
    await screen.findAllByText(/^1\s000,00$/);
    expect(settled().filter(([isAsked, isEmpty]) => isAsked === isEmpty)).toEqual([]);
  });

  it('asks for no quote before there is an amount', async () => {
    const asked = PURCHASES.find(
      (doc) =>
        doc.type === 'FACTURE_FOURNISSEUR' &&
        doc.status === 'VALIDATED' &&
        compare(doc.netPayable, doc.settledAmount) > 0,
    );
    if (!asked) throw new Error('The sample needs an open supplier invoice.');
    open(`/purchases/invoices/${asked.id}`);
    const bodies: string[] = [];
    const answer = globalThis.fetch;
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      if (/quotes$/.test(String(input)) && typeof init?.body === 'string') bodies.push(init.body);
      return answer(input, init);
    });
    await screen.findAllByText(asked.number ?? '');
    await cashier().keyboard('{F10}');
    await waitFor(() => {
      expect(bodies.length).toBeGreaterThan(0);
    });
    expect(bodies.filter((body) => body.includes('"parts":[]'))).toEqual([]);
  });

  it('will not record a cheque without its number and its bank', async () => {
    const user = cashier();
    open('/treasury/payments/new');
    await screen.findByRole('combobox', { name: /Nom, code/ });
    await user.keyboard('bab ezz');
    await screen.findByRole('option', { name: /Bab Ezzouar/ });
    await user.keyboard('{Enter}');
    await user.click(await screen.findByRole('radio', { name: 'Chèque' }));
    await user.type(screen.getByLabelText('Montant'), '5000');
    await user.keyboard('{F9}');
    expect(await screen.findAllByText('À remplir.')).toHaveLength(2);
  });
});

describe('the cheque portfolio', () => {
  it('sends the chosen cheques to the bank on one slip', async () => {
    const user = cashier();
    open('/treasury/checks');
    const [first] = await screen.findAllByRole('checkbox');
    first?.focus();
    await user.keyboard(' {ArrowDown} ');
    await screen.findByText('2 chèques à remettre');
    await user.type(screen.getByLabelText('Numéro du bordereau'), '0317');
    await user.keyboard('{F9}');
    await screen.findByText('2 chèques remis en banque.');
    await screen.findByText('0 chèque à remettre');
  });
});

describe('the evening count', () => {
  it('asks why the drawer is short, then seals the day', async () => {
    const user = cashier();
    open('/treasury/closings');
    await screen.findByRole('button', { name: /Compter la caisse/ });
    await user.keyboard('{F9}');
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Caisse 1/ }));
    const notes = await screen.findByLabelText('Nombre de 2000 DA');
    await user.type(notes, '10{Enter}');
    expect(document.activeElement).toBe(screen.getByLabelText('Nombre de 1000 DA'));
    await user.keyboard('{F9}');
    const why = await screen.findByLabelText('Motif de l’écart');
    await waitFor(() => {
      expect(document.activeElement).toBe(why);
    });
    await user.keyboard('Versement non saisi');
    await user.keyboard('{F9}');
    await screen.findByText(/^Clôture Z/);
    await screen.findByText('Espèces comptées');
    expect(screen.queryByLabelText('Nombre de 2000 DA')).toBeNull();
  });
});

describe('an expense', () => {
  it('keeps its receipt within reach of whoever sees it', async () => {
    const user = cashier();
    const { requests } = open('/treasury/expenses');
    await screen.findByText('Gasoil camion 2');
    expect(screen.queryByRole('button', { name: /^Reçu, / })).toBeNull();
    await user.keyboard('{F3}');
    const dialog = await screen.findByRole('dialog');
    await user.upload(
      within(dialog).getByLabelText('Photo ou scan du reçu'),
      new File([Uint8Array.of(0x89, 0x50)], 'recu.png', { type: 'image/png' }),
    );
    await within(dialog).findByText('recu.png');
    await user.type(within(dialog).getByLabelText('Objet'), 'Timbres');
    await user.type(within(dialog).getByLabelText(/^Montant/), '500');
    await user.selectOptions(within(dialog).getByLabelText('Rubrique'), 'Fournitures de bureau');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await user.click(await screen.findByRole('button', { name: 'Reçu, Timbres' }));
    await waitFor(() => {
      expect(requests.some(({ url }) => /\/expenses\/[0-9a-f-]+\/receipt$/.test(url))).toBe(true);
    });
  });
});
