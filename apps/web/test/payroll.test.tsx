import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { makeSnapshot } from '@zaki/ui/testing';
import type { MockState } from '../mock/state.js';
import { open } from './helpers.js';

const withPayroll = (state: MockState) => {
  state.rights = makeSnapshot({ modules: ['wholesale_core', 'payroll_hr'] });
};
const openPayroll = (path: string, change: (state: MockState) => void = () => undefined) =>
  open(path, (state) => {
    withPayroll(state);
    change(state);
  });

describe('the payroll of a month', () => {
  it('is checked, then validated from the keyboard', async () => {
    const user = userEvent.setup();
    openPayroll('/payroll/payslips');
    expect(await screen.findByText('Où va le coût du mois')).toBeTruthy();
    // A day with one punch is worth a look, but does not hold the pay back.
    expect(screen.getByText(/2 journées avec un seul pointage/)).toBeTruthy();
    await user.keyboard('{F9}');
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Valider la paie' }));
    await waitFor(() => {
      expect(screen.queryByText('Avant de valider')).toBeNull();
      expect(screen.queryByRole('button', { name: /Recalculer/ })).toBeNull();
    });
  });

  it('opens a payslip that explains its tax, then the next one', async () => {
    const user = userEvent.setup();
    openPayroll('/payroll/payslips');
    await user.click(await screen.findByText('Zerrouki Hakim', { selector: 'table *' }));
    expect(await screen.findByText('Comment l’IRG est trouvé')).toBeTruthy();
    expect(screen.getAllByText(/mille .* dinars algériens/).length).toBeGreaterThan(0);
    await user.keyboard('{Alt>}{ArrowRight}{/Alt}');
    expect((await screen.findAllByText('Belaïd Nassim')).length).toBeGreaterThan(0);
  });
});

describe('attendance', () => {
  it('completes a day that has one punch', async () => {
    const user = userEvent.setup();
    openPayroll('/payroll/attendance');
    const [odd] = await screen.findAllByText('!', { selector: 'button, button *' });
    if (!odd) throw new Error('No day to correct');
    expect(screen.getByText('À corriger (3)')).toBeTruthy();
    await user.click(odd);
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Départ'), '17:04');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('À corriger (2)')).toBeTruthy();
  });

  it('reads a file and says what it leaves out before saving', async () => {
    const user = userEvent.setup();
    openPayroll('/payroll/attendance');
    await screen.findByText(/À corriger/);
    await user.keyboard('{F3}');
    await screen.findByRole('heading', { name: 'Importer la pointeuse' });
    const month = /(\d{4}-\d{2})$/.exec(window.location.pathname)?.[1] ?? '';
    const [year, number] = month.split('-');
    const date = `02/${number}/${year}`;
    const file = new File(
      [`Badge;Date;Heure\n1;${date};08:00\n1;${date};17:00\n99;${date};08:00\n`],
      'depot.csv',
      { type: 'text/csv' },
    );
    const input = document.querySelector<HTMLInputElement>('input[type=file]');
    if (!input) throw new Error('No file field');
    fireEvent.change(input, { target: { files: [file] } });
    expect((await screen.findAllByText('Badge inconnu')).length).toBeGreaterThan(0);
    expect(screen.getByText(/11 employés absents du fichier/)).toBeTruthy();
    await user.keyboard('{F9}');
    await waitFor(() => {
      expect(window.location.pathname).toBe(`/payroll/attendance/${month}`);
    });
  });
});

it('tries a formula while it is typed, and names the word it does not know', async () => {
  const user = userEvent.setup();
  openPayroll('/payroll/rubriques');
  await user.click(await screen.findByRole('link', { name: /Prime de responsabilité/ }));
  const formula = await screen.findByDisplayValue('VALEUR * PRESENCE');
  expect(await screen.findByText(/1\s500,00/)).toBeTruthy();
  await user.clear(formula);
  await user.type(formula, 'SALAIR * 2');
  expect((await screen.findAllByText(/SALAIR(?!E)/)).length).toBeGreaterThan(0);
});

it('does not produce a DAS while a social security number is missing', async () => {
  openPayroll('/payroll/declarations/das');
  expect(await screen.findByText('Numéro absent')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Compléter' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Produire la DAS/ })).toBeNull();
});

it('reads from right to left in Arabic, with Arabic names', async () => {
  const user = userEvent.setup();
  openPayroll('/payroll/payslips');
  await screen.findByText('Où va le coût du mois');
  await user.click(screen.getByRole('radio', { name: /عربي/ }));
  expect(await screen.findByText('زروقي حكيم')).toBeTruthy();
  expect(document.documentElement.dir).toBe('rtl');
});

it('is nowhere to be seen without the module', async () => {
  open('/payroll/payslips', (state) => {
    state.rights = makeSnapshot({ modules: ['wholesale_core'] });
  });
  await screen.findByRole('navigation', { name: /.*/ }).catch(() => undefined);
  await waitFor(() => {
    expect(document.body.textContent).not.toBe('');
  });
  expect(screen.queryByText('Paie')).toBeNull();
  expect(screen.queryByText('Où va le coût du mois')).toBeNull();
});
