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
  // A lot already in stock brings its date along.
  expect(focused()).toBe('Lot, TOM-0400');
  await user.keyboard('t2609{Enter}');
  await waitFor(() => {
    expect((document.activeElement as HTMLInputElement).value).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
  });
  await user.keyboard('{Enter}');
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

it('receives two lots of one article with the crates that were counted', async () => {
  const user = userEvent.setup({ delay: 60 });
  open('/purchases/receipts/new');
  await screen.findByRole('combobox', { name: /Nom, code/ });
  await user.keyboard('ighil');
  await screen.findByRole('option', { name: /Boissons Ighil/ });
  await user.keyboard('{Enter}');
  await waitFor(() => {
    expect(document.activeElement).toBe(screen.getByLabelText('N° pièce'));
  });
  await user.keyboard('{Enter}{Enter}');
  expect(focused()).toMatch(/Référence, désignation/);
  await user.keyboard('jus-1{Enter}');
  await waitFor(() => {
    expect(focused()).toBe('Quantité, JUS-1000');
  });
  await user.keyboard('10{Enter}');
  await screen.findByText('Lot à saisir');
  await user.keyboard('{F9}');
  expect(await screen.findByText('Saisissez le lot de JUS-1000.')).toBeTruthy();
  await waitFor(() => {
    expect(focused()).toBe('Lot, JUS-1000');
  });
  await user.keyboard('n1{Enter}01062028{Enter}');

  await user.keyboard('{F7}');
  await user.click(await screen.findByRole('button', { name: 'Un autre lot du même article' }));
  await waitFor(() => {
    expect(focused()).toBe('Quantité, JUS-1000');
  });
  await user.keyboard('4{Enter}n2{Enter}01072028{Enter}');
  // One crate at 150 DA for each pack: 14 of them, on top of the TTC.
  expect(await screen.findByText('2 100,00')).toBeTruthy();

  await user.click(screen.getByRole('button', { name: 'Modifier' }));
  const count = await screen.findByLabelText('Nombre, Casier plastique');
  await user.clear(count);
  await user.type(count, '12');
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(await screen.findByText('1 800,00')).toBeTruthy();
  expect(screen.getByText('Comptés à la main.')).toBeTruthy();

  await user.keyboard('{F9}');
  expect(await screen.findByText(/^BR-\d{4}-\d+ validé$/)).toBeTruthy();
  expect(screen.getByText('N1')).toBeTruthy();
  expect(screen.getByText('N2')).toBeTruthy();
}, 30_000);
