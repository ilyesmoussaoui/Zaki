import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { formatAmount } from '@zaki/i18n';
import { describe, expect, it, onTestFinished } from 'vitest';
import { PURCHASES } from '../mock/purchasing.js';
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
    const invoice = PURCHASES.find(({ supplierNumber }) => supplierNumber === '1187/2026')!;
    const older = { ...invoice, id: crypto.randomUUID(), number: 'FF-OLD', dueDate: '2020-01-01' };
    PURCHASES.push(older);
    onTestFinished(() => void PURCHASES.splice(PURCHASES.indexOf(older), 1));
    const user = cashier();
    open(`/treasury/payments/new?supplier=${invoice.supplierId}&document=${invoice.id}`);
    expect((await screen.findByRole<HTMLInputElement>('radio', { name: 'Au choix' })).checked).toBe(
      true,
    );
    const shown = (amount: string) =>
      new RegExp(`^${formatAmount(amount).replaceAll(/\s/g, '\\s')}$`);
    // The payment follows it, and the older one receives nothing: its share is a dash.
    const row = (await screen.findByText(invoice.number!)).closest('[role=row], tr')!;
    await waitFor(() => {
      expect(within(row as HTMLElement).getAllByText(shown(invoice.netPayable))).toHaveLength(3);
    });
    expect(screen.getByText('FF-OLD').closest('[role=row], tr')?.textContent).toMatch(/–$/);
    // Less money than the invoice: it goes to that invoice all the same.
    await user.keyboard('{F10}');
    await user.keyboard('5000');
    expect(await within(row as HTMLElement).findByText(/^5\s000,00$/)).toBeTruthy();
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
