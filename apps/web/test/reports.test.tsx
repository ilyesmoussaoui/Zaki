import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { makeSnapshot } from '@zaki/ui/testing';
import { describe, expect, it } from 'vitest';
import type { MockState } from '../mock/state.js';
import { toCsv } from '../src/reports/figures.js';
import { open } from './helpers.js';

const without = (permission: string) => (state: MockState) => {
  for (const dossier of state.me?.dossiers ?? []) {
    dossier.permissions = dossier.permissions.filter((key) => key !== permission);
  }
};

describe('the sales report', () => {
  it('shows the turnover, the month before and who bought', async () => {
    const user = userEvent.setup();
    open('/reports/sales');
    expect(await screen.findByText('Chiffre d’affaires HT, en DA')).toBeTruthy();
    expect(screen.getByText('En hausse')).toBeTruthy();
    const clients = screen.getByRole('table', { name: 'Client' });
    expect(within(clients).getByText('SARL Mitidja Distribution')).toBeTruthy();
    // Nothing on this page tells what the goods cost.
    expect(screen.queryByText(/marge|coût/i)).toBeNull();

    await user.click(screen.getByRole('radio', { name: 'Article' }));
    const products = await screen.findByRole('table', { name: 'Article' });
    expect(await within(products).findByText('Café moulu 250 g')).toBeTruthy();
  });

  it('reads the chart with the arrow keys, and opens a month of the year', async () => {
    const user = userEvent.setup();
    open('/reports/sales');
    await user.click(await screen.findByRole('radio', { name: 'Toute l’année' }));
    const chart = await screen.findByRole('group', { name: 'Ventes par mois, HT' });
    chart.focus();
    await user.keyboard('{ArrowLeft>12/}');
    expect(await screen.findByText(/^janvier/)).toBeTruthy();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('group', { name: 'Ventes par jour, HT' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^janvier/ }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('offers a cut only when the company has what it is about', async () => {
    open('/reports/sales', (state) => {
      state.rights = makeSnapshot({ modules: ['wholesale_core'] });
    });
    expect(await screen.findByRole('radio', { name: 'Famille' })).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'Dépôt' })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Commercial' })).toBeNull();
  });
});

describe('the margin report', () => {
  it('lists what was sold under its cost', async () => {
    open('/reports/margins');
    expect(await screen.findByText('Marge brute HT, en DA')).toBeTruthy();
    expect(screen.getByText('Vendu sous le coût')).toBeTruthy();
    expect(screen.getByText('Taux de marge sur HT')).toBeTruthy();
  });

  it('leaves no trace for people who may not see costs', async () => {
    open('/reports/margins', without('inventory.cost.read'));
    expect(await screen.findByRole('link', { name: 'Rapports' })).toBeTruthy();
    expect(screen.queryByText('Marge brute HT, en DA')).toBeNull();
    expect(screen.queryByText('Marges')).toBeNull();
  });
});

it('writes a file that Excel reads, and that runs no formula', () => {
  const csv = toCsv([
    [{ text: 'Client' }, { text: 'Ventes HT' }],
    [{ text: '=HYPERLINK("x")' }, { figure: '-1250.5000' }],
    [{ text: 'مقهى "النخيل"' }, { figure: null }],
  ]);
  expect(csv).toBe(
    '\uFEFF"Client";"Ventes HT"\r\n"\'=HYPERLINK(""x"")";-1250,5000\r\n"مقهى ""النخيل""";\r\n',
  );
});
