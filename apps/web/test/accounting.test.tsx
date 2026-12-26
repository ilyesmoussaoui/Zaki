import { makeSnapshot } from '@zaki/ui/testing';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { open } from './helpers.js';

const accountant = () => userEvent.setup({ delay: 60 });
const portalRights = (portal: boolean) =>
  makeSnapshot({
    modules: ['wholesale_core', 'scf_accounting'],
    flags: ['enable_auto_scf_posting', ...(portal ? ['enable_accountant_portal' as const] : [])],
  });

it('takes an entry from the keyboard alone and validates it', async () => {
  const user = accountant();
  open('/accounting/journals/new', (state) => (state.rights = portalRights(true)));
  expect(await screen.findByLabelText('Libellé')).toBe(document.activeElement);
  await user.keyboard('Assurance flotte{Enter}');
  await user.keyboard('616');
  await screen.findByRole('option', { name: /Primes d.assurances/ });
  await user.keyboard('{Enter}64200,50{Enter}{Enter}{Enter}401');
  await screen.findByRole('option', { name: /Fournisseurs de stocks/ });
  await user.keyboard('{Enter}');
  // A supplier account asks whose it is, and the amount that is missing is already there.
  await screen.findByRole('dialog', { name: 'Choisir le tiers' });
  await user.keyboard('Djurdj');
  await screen.findByRole('option', { name: /Limonaderie/ });
  await user.keyboard('{Enter}');
  expect(await screen.findByText('Équilibrée')).toBeTruthy();
  await waitFor(() => {
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/Crédit/);
  });
  await user.keyboard('{F9}');
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: /Valider/ }));
  expect(await screen.findByRole('heading', { name: /^OD-\d{4}-\d{2}-\d{6}$/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Contrepasser' })).toBeTruthy();
});

it('letters an invoice with its payment only when they cancel out', async () => {
  const user = userEvent.setup();
  open('/accounting/lettering', (state) => (state.rights = portalRights(true)));
  const boxes = await screen.findAllByRole('checkbox');
  const [, invoice, , payment] = boxes;
  if (!invoice || !payment) throw new Error('No open lines');
  await user.click(invoice);
  await user.keyboard('{F9}');
  // One line alone is never lettered.
  expect(screen.getAllByRole('checkbox')).toHaveLength(boxes.length);
  await user.click(payment);
  expect(await screen.findByText('Les lignes s’annulent')).toBeTruthy();
  await user.keyboard('{F9}');
  await waitFor(() => {
    expect(screen.getAllByRole('checkbox')).toHaveLength(boxes.length - 2);
  });
});

it('proves the balance against the journals and opens the ledger of an account', async () => {
  const user = userEvent.setup();
  open('/accounting/trial-balance', (state) => (state.rights = portalRights(true)));
  expect(await screen.findByText('La balance est égale aux journaux')).toBeTruthy();
  // The printed copy lives outside the page.
  const table = within(screen.getByRole('main')).getByRole('table', {
    name: 'Balance des comptes',
  });
  await user.click(within(table).getByRole('link', { name: /^411/ }));
  expect(await screen.findByRole('heading', { name: /^411/ })).toBeTruthy();
});

it('counts the deliveries to invoice only after the accountant accepts', async () => {
  const user = userEvent.setup();
  open('/accounting/periods', (state) => (state.rights = portalRights(true)));
  // The month before the current one is the first that is still open.
  await user.click((await screen.findAllByRole('button', { pressed: false })).at(-1)!);
  await user.click(await screen.findByRole('button', { name: 'Passer l’écriture' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).toMatch(/334.080,60 DA au compte 418/);
  await user.click(within(dialog).getByRole('button', { name: 'Passer l’écriture' }));
  expect(await screen.findByRole('link', { name: /^OD-/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Passer l’écriture' })).toBeNull();
});

describe('the space of the accountant', () => {
  it('does not exist without its switch', async () => {
    open('/accounting/portal', (state) => (state.rights = portalRights(false)));
    expect(await screen.findByRole('heading', { name: 'Page introuvable' })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Espace du comptable/);
  });

  it('lists the companies the accountant follows, without any way to write', async () => {
    open('/accounting/portal', (state) => {
      state.rights = portalRights(true);
      for (const dossier of state.me?.dossiers ?? []) {
        dossier.permissions = ['accounting.entry.read', 'accounting.portal.read'];
      }
    });
    expect(await screen.findByRole('heading', { name: 'SARL Tell Négoce' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'EURL Tell Blida' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Donner un accès' })).toBeNull();
  });

  it('shows the journals to a reader without the actions', async () => {
    open('/accounting/journals', (state) => {
      state.rights = portalRights(true);
      for (const dossier of state.me?.dossiers ?? []) {
        dossier.permissions = ['accounting.entry.read', 'accounting.portal.read'];
      }
    });
    await screen.findByRole('heading', { name: 'Journaux' });
    await screen.findByText('Écritures validées');
    expect(screen.queryByRole('button', { name: /Nouvelle écriture/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Nouvelle écriture/ })).toBeNull();
  });
});
