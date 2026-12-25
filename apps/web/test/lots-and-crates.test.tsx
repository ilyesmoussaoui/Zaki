import { makeSnapshot } from '@zaki/ui/testing';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { open } from './helpers.js';

const typist = () => userEvent.setup({ delay: 60 });

describe('lots', () => {
  it('shows what expires first, and only what is asked for', async () => {
    const user = typist();
    open('/stock/lots');
    await screen.findByText('T2512');
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows[0]?.textContent).toContain('T2512');
    expect(rows[0]?.textContent).toContain('Périmé');
    await user.click(await screen.findByRole('button', { name: /Dans les 30 jours/ }));
    await waitFor(() => {
      expect(screen.queryByText('T2512')).toBeNull();
    });
    expect(screen.getByText('J2606')).toBeTruthy();
  });

  it('is recalled with a reason, and says whom to call', async () => {
    const user = typist();
    open('/stock/lots');
    await user.click(await screen.findByRole('link', { name: 'J2606' }));
    await user.click(await screen.findByRole('button', { name: 'Rappeler le lot' }));
    await user.type(await screen.findByLabelText('Motif'), 'Goût anormal');
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Rappeler le lot' }));
    expect(await screen.findByText('Goût anormal')).toBeTruthy();
    expect(screen.getByText(/3 clients à prévenir/)).toBeTruthy();
    const phones = screen.getAllByRole('link').filter((link) => link.matches('[href^="tel:"]'));
    expect(phones.length).toBe(4);
    expect(screen.queryByRole('button', { name: 'Rappeler le lot' })).toBeNull();
  });
});

describe('returnable packaging', () => {
  it('takes back what a client brings, and no more than he holds', async () => {
    const user = typist();
    open('/stock/deposits');
    await user.click(await screen.findByRole('link', { name: 'SARL Mitidja Distribution' }));
    await screen.findByText('Il garde des nôtres');
    await user.keyboard('{F3}');
    const count = await screen.findByLabelText('Quantité, Casier plastique');
    await user.type(count, '200');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('108 au plus.')).toBeTruthy();
    await user.clear(count);
    await user.type(count, '30');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    // 78 crates left, at 150 DA.
    expect((await screen.findAllByText('11 700,00')).length).toBeGreaterThan(0);
    const last = screen.getAllByRole('row')[1];
    if (!last) throw new Error('No movement');
    await user.click(within(last).getByRole('button', { name: 'Annuler' }));
    await user.type(await screen.findByLabelText('Motif'), 'Mauvais client');
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getAllByRole('button', { name: 'Annuler' }).at(-1) ?? dialog);
    await waitFor(() => {
      expect(screen.getAllByText('16 200,00').length).toBeGreaterThan(0);
    });
    expect(screen.getByText('Annulation')).toBeTruthy();
  });

  it('starts a balance for someone who had none', async () => {
    const user = typist();
    open('/stock/deposits');
    await screen.findByText('SARL Marché du Port');
    await user.keyboard('{F3}');
    await screen.findByRole('combobox', { name: /Nom/ });
    await user.keyboard('tassili');
    await screen.findByRole('option', { name: /Tassili/ });
    await user.keyboard('{Enter}');
    await user.type(await screen.findByLabelText('Quantité, Palette bois'), '7');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText(/Trop court/)).toBeTruthy();
    await user.type(screen.getByLabelText('Motif'), 'Solde de départ');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect((await screen.findAllByText('8 400,00')).length).toBeGreaterThan(0);
  });
});

it('names neither lots nor crates in a company that has neither', async () => {
  open('/purchases/receipts', (state) => {
    state.rights = makeSnapshot({ modules: ['wholesale_core'] });
  });
  await screen.findByRole('heading', { level: 1 });
  expect(screen.queryByText(/Lots|consign/i)).toBeNull();
});
