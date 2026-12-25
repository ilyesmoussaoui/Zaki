import { makeSnapshot } from '@zaki/ui/testing';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import type { MockState } from '../mock/state.js';
import { open } from './helpers.js';

const withImports = (state: MockState) => {
  state.rights = makeSnapshot({
    modules: ['wholesale_core', 'multi_warehouse', 'batch_fefo', 'import_d10'],
  });
};
const focused = () => document.activeElement?.getAttribute('aria-label') ?? '';
/** The file of an incoming supplier, from the list. */
async function openFile(number: string) {
  await userEvent.click((await screen.findByText(number)).closest('a') ?? document.body);
  await screen.findByText('Dossier d’importation');
}

it('does not exist for a company without the module', async () => {
  open('/import/files');
  await screen.findByRole('link', { name: 'Achats' });
  expect(screen.queryByRole('link', { name: 'Import' })).toBeNull();
  expect(screen.queryByText('Dossiers D10')).toBeNull();
});

it('opens a file, enters its invoice and shows what each piece costs, without the mouse', async () => {
  const user = userEvent.setup({ delay: 40 });
  const { requests } = open('/import/files/new', withImports);
  await screen.findByRole('combobox', { name: /Nom, code/ });
  await user.keyboard('kordoba');
  await screen.findByRole('option', { name: /Kordoba/ });
  await user.keyboard('{Enter}');
  await waitFor(() => {
    expect(screen.getByLabelText<HTMLSelectElement>('Devise').value).toBe('EUR');
  });
  await user.keyboard('{F9}');
  await screen.findByText('Pas encore de facture');
  await user.keyboard('{F9}');
  await user.type(await screen.findByLabelText('N° facture'), 'KT-1');
  await user.type(screen.getByLabelText('Date'), '20122026');
  await user.type(screen.getByLabelText('1 EUR ='), '150,5');
  await user.keyboard('{F2}');
  await user.keyboard('sav-04');
  await screen.findByRole('option', { name: /SAV-0400/ });
  await user.keyboard('{Enter}');
  await waitFor(() => {
    expect(focused()).toBe('Quantité, SAV-0400');
  });
  await user.keyboard('10{Enter}');
  expect(focused()).toBe('Prix EUR, SAV-0400');
  await user.keyboard('8,25{Enter}');
  // 10 cartons at 8.25 EUR, at 150.5 dinars.
  expect((await screen.findAllByText('12 416,25')).length).toBeGreaterThan(0);
  await user.keyboard('{F9}');
  await screen.findByText('Dossier d’importation');
  // One of the 200 pieces.
  expect((await screen.findAllByText('62,0813')).length).toBeGreaterThan(0);
  expect(requests.filter(({ url }) => url.endsWith('/invoices')).length).toBe(1);
}, 20_000);

it('works out customs from a percentage, posts it, and puts it in the cost', async () => {
  const user = userEvent.setup({ delay: 40 });
  open('/import/files', withImports);
  await openFile('IMP-2026-0003');
  await user.keyboard('{F6}');
  await screen.findByText('Quittance de douane');
  const duty = await screen.findByLabelText('Montant, Droits de douane');
  await user.click(duty);
  await user.keyboard('15 %{Enter}');
  // 15 % of 4 644 620.40: goods at the customs rate, and freight paid apart.
  expect((await screen.findAllByText('696 693,06')).length).toBeGreaterThan(0);
  // The TVA stands on the goods and the duty together.
  expect(screen.getByLabelText<HTMLInputElement>('Base').value).toBe('5341313,46');
  await user.keyboard('{F9}');
  const paper = (await screen.findByText('Quittance de douane')).closest('section');
  expect(paper && within(paper).getByText('Comptabilisée')).toBeTruthy();
  expect(screen.getAllByText('5 423 247,86').length).toBeGreaterThan(0);
}, 20_000);

it('refuses to post an invoice of charges nobody signed, and keeps it as an estimate', async () => {
  const user = userEvent.setup({ delay: 40 });
  const { requests } = open('/import/files', withImports);
  await openFile('IMP-2026-0004');
  await user.keyboard('{F8}');
  await user.click(await screen.findByRole('button', { name: 'Fret international' }));
  await waitFor(() => {
    expect(focused()).toBe('Montant, Fret international');
  });
  await user.keyboard('250000{F9}');
  expect(await screen.findByText(/Choisissez le prestataire, puis/)).toBeTruthy();
  expect(requests.some(({ url }) => url.includes('charge-documents'))).toBe(false);
  await user.keyboard('{Control>}s{/Control}');
  expect(await screen.findByText('Estimation')).toBeTruthy();
  expect(screen.getAllByText('1 501 207,50').length).toBeGreaterThan(0);
}, 20_000);

it('carries a late charge to stock, then closes the file', async () => {
  const user = userEvent.setup({ delay: 40 });
  open('/import/files', withImports);
  await openFile('IMP-2026-0002');
  expect(screen.getByText('Le prix de revient a changé')).toBeTruthy();
  await user.keyboard('{F9}');
  const ask = await screen.findByRole('dialog');
  await user.click(within(ask).getByRole('button', { name: 'Reporter au stock' }));
  await waitFor(() => {
    expect(screen.queryByText('Le prix de revient a changé')).toBeNull();
  });
  await user.keyboard('{F9}');
  await user.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: 'Clôturer le dossier' }),
  );
  expect(await screen.findByRole('button', { name: 'Rouvrir le dossier' })).toBeTruthy();
}, 20_000);
