import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { makeSnapshot } from '@zaki/ui/testing';
import { algiersDate } from '@zaki/i18n';
import type { MockState } from '../mock/state.js';
import { monthBefore } from '../src/shared/period.js';
import { open } from './helpers.js';

const seller = () => userEvent.setup({ delay: 60 });
const LAST = monthBefore(algiersDate(new Date()), 1);
const NOW = monthBefore(algiersDate(new Date()), 0);
const bought = (state: MockState) => {
  state.rights = makeSnapshot({
    modules: ['wholesale_core', 'sales_commissions'],
    flags: ['enable_check_portfolio'],
  });
};
const only = (permissions: readonly string[]) => (state: MockState) => {
  bought(state);
  const [dossier] = state.me?.dossiers ?? [];
  if (!dossier) throw new Error('No sample company');
  dossier.permissions = dossier.permissions.filter((key) => permissions.includes(key));
};

describe('the commissions of a month', () => {
  it('cannot be validated while the month is running', async () => {
    open(`/sales/commissions/${NOW}`, bought);
    await screen.findByText('Samir Haddad');
    expect(screen.queryByRole('button', { name: /Valider le mois/ })).toBeNull();
  });

  it('are corrected, validated and paid, one after the other', async () => {
    const user = seller();
    const { requests } = open(`/sales/commissions/${LAST}`, bought);
    await user.click(await screen.findByRole('link', { name: /Lotfi Meziane/ }));
    await screen.findByText('Règlement annulé');
    await user.keyboard('{F9}');
    await user.click(await screen.findByLabelText('Corriger le montant'));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Correction, en DA/), '1000,50');
    await user.click(within(dialog).getByRole('button', { name: 'Valider la commission' }));
    expect(requests.some(({ url }) => url.endsWith('/validate'))).toBe(false);
    await user.type(within(dialog).getByLabelText('Motif'), 'Prime de lancement');
    await user.click(within(dialog).getByRole('button', { name: 'Valider la commission' }));
    await screen.findByText('Prime de lancement');

    await user.keyboard('{F9}');
    const pay = await screen.findByRole('dialog', { name: 'Payer Lotfi Meziane' });
    await waitFor(() => {
      expect(within(pay).getAllByRole('option').length).toBeGreaterThan(3);
    });
    const [account, category] = within(pay).getAllByRole('combobox');
    if (!account || !category) throw new Error('No fields');
    await user.selectOptions(account, within(pay).getByRole('option', { name: /Caisse 1/ }));
    await user.selectOptions(category, 'Commissions sur ventes');
    await user.click(within(pay).getByRole('button', { name: 'Payer' }));
    expect(await screen.findByText('Par la trésorerie')).toBeTruthy();
  });

  it('are validated together with Enter', async () => {
    const user = seller();
    open(`/sales/commissions/${LAST}`, bought);
    await screen.findByText('Samir Haddad');
    await user.keyboard('{F9}');
    await screen.findByText(/seront validées/);
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Mois validé')).toBeTruthy();
  });
});

describe('a plan', () => {
  it('is refused with a hole, then saved', async () => {
    const user = seller();
    const { requests } = open('/sales/commissions/plans/new', bought);
    await user.type(await screen.findByLabelText('Nom'), 'Grands comptes');
    await user.type(screen.getByLabelText('Code'), 'gc');
    await user.type(screen.getByLabelText('Taux, %'), '1');
    await user.click(screen.getByRole('button', { name: 'Ajouter un palier' }));
    const second = screen.getAllByRole('listitem').find((item) => /Palier 2/.test(item.innerHTML));
    if (!second) throw new Error('No second tier');
    await user.type(within(second).getByLabelText('À partir de'), '0');
    await user.type(within(second).getByLabelText('Taux, %'), '2,5');
    await user.keyboard('{F9}');
    expect(await screen.findByText('Ce palier doit dépasser le précédent.')).toBeTruthy();
    await user.type(within(second).getByLabelText('À partir de'), '500000');
    await user.keyboard('{F9}');
    await screen.findByText('Personne pour le moment');
    expect(requests.filter(({ url }) => url.endsWith('/commission-plans')).length).toBeGreaterThan(
      0,
    );
  });
});

it('shows a seller their own months and nobody else', async () => {
  open(`/sales/commissions/${LAST}`, only(['commissions.own.read']));
  expect(await screen.findByRole('heading', { name: 'Mes commissions' })).toBeTruthy();
  expect(screen.queryByText('Lotfi Meziane')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Barèmes' })).toBeNull();
});

it('is absent when the company did not buy it', async () => {
  const { requests } = open(`/sales/commissions/${LAST}`, (state) => {
    state.rights = makeSnapshot({ modules: ['wholesale_core'] });
  });
  await screen.findByRole('link', { name: 'Ventes' });
  expect(document.body.textContent).not.toMatch(/commission/i);
  expect(requests.some(({ url }) => url.includes('commission'))).toBe(false);
});
