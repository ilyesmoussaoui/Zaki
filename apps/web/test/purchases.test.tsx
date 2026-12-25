import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { open } from './helpers.js';

const focused = () => document.activeElement?.getAttribute('aria-label') ?? '';

it('enters a supplier invoice without the mouse, and refuses it without its number', async () => {
  const user = userEvent.setup({ delay: 60 });
  const { requests } = open('/purchases/invoices/new');
  await screen.findByRole('combobox', { name: /Nom, code/ });
  await user.keyboard('conserverie');
  await screen.findByRole('option', { name: /Conserverie/ });
  await user.keyboard('{Enter}');
  // The number and the date of the supplier's paper come first. Enter passes over them.
  await waitFor(() => {
    expect(document.activeElement).toBe(screen.getByLabelText('N° pièce'));
  });
  await user.keyboard('{Enter}{Enter}{Enter}');
  expect(focused()).toMatch(/Référence, désignation/);
  await user.keyboard('tom-04{Enter}');
  await waitFor(() => {
    expect(focused()).toBe('Quantité, TOM-0400');
  });
  await user.keyboard('40{Enter}');
  // The last price paid is already there.
  expect(focused()).toBe('Prix unitaire HT, TOM-0400');
  expect((document.activeElement as HTMLInputElement).value).toBe('2980');
  await user.keyboard('{Enter}{Enter}');
  await waitFor(() => {
    expect(screen.getAllByText('141 848,00').length).toBeGreaterThan(0);
  });
  await user.keyboard('{F9}');
  expect(await screen.findByText(/Saisissez le numéro et la date/)).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByLabelText('N° pièce'));
  await user.type(screen.getByLabelText('N° pièce'), 'FA 881');
  await user.type(screen.getByLabelText('Sa date'), '20122026');
  await user.keyboard('{F9}');
  expect((await screen.findAllByRole('button', { name: /Régler le fournisseur/ })).length).toBe(2);
  expect(requests.filter(({ url }) => url.endsWith('/validate')).length).toBe(2);
}, 20_000);
