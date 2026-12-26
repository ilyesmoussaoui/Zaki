import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it } from 'vitest';
import { makeSnapshot } from '@zaki/ui/testing';
import { open } from './helpers.js';

beforeAll(() => {
  // jsdom has no object URLs.
  URL.createObjectURL = () => 'blob:sample';
  URL.revokeObjectURL = () => undefined;
});
const typist = () => userEvent.setup({ delay: 60 });

describe('the company page', () => {
  it('shows what will print, and saves only after a change', async () => {
    const user = typist();
    const { requests } = open('/settings/company');
    const phone = await screen.findByLabelText<HTMLInputElement>('Téléphone');
    expect(screen.queryByRole('button', { name: /Enregistrer/ })).toBeNull();
    await user.clear(phone);
    await user.type(phone, '021 11');
    expect(screen.getByText(/021 11 · contact@/)).toBeTruthy();
    await user.keyboard('{F9}');
    expect(await screen.findByText('Société enregistrée.')).toBeTruthy();
    expect(requests.filter(({ url }) => url.endsWith('/company')).length).toBeGreaterThan(1);
  });

  it('keeps the number and the date of the authorisation together', async () => {
    const user = typist();
    open('/settings/company');
    await user.clear(await screen.findByLabelText('N° d’autorisation'));
    await user.keyboard('{F9}');
    expect(await screen.findByText('Le numéro et la date vont ensemble.')).toBeTruthy();
    expect(screen.queryByText('Société enregistrée.')).toBeNull();
  });

  it('lets the vans invoice only where the subscription has it', async () => {
    const user = typist();
    open('/settings/company');
    await user.click(await screen.findByLabelText(/Les camions remettent une facture/));
    await user.keyboard('{F9}');
    expect(await screen.findByText('Société enregistrée.')).toBeTruthy();
    const box = screen.getByLabelText<HTMLInputElement>(/Les camions remettent une facture/);
    expect(box.checked).toBe(true);
    expect(screen.queryByRole('button', { name: /Enregistrer/ })).toBeNull();
  });

  it('does not mention vans to a company without them', async () => {
    open('/settings/company', (state) => {
      state.rights = makeSnapshot({ modules: ['wholesale_core'] });
    });
    await screen.findByLabelText('Téléphone');
    expect(screen.queryByText(/camions/)).toBeNull();
  });

  it('refuses a logo too heavy to print, before sending it', async () => {
    const user = typist();
    const { requests } = open('/settings/company');
    const input = await screen.findByLabelText<HTMLInputElement>('Logo');
    await user.upload(
      input,
      new File([new Uint8Array(500 * 1024 + 1)], 'logo.png', { type: 'image/png' }),
    );
    expect(await screen.findByText(/dépasse 500 Ko/)).toBeTruthy();
    expect(requests.some(({ url }) => url.includes('/files'))).toBe(false);
  });

  it('is read only without the right to change it', async () => {
    open('/settings/company', (state) => {
      for (const dossier of state.me?.dossiers ?? []) {
        dossier.permissions = dossier.permissions.filter((key) => key !== 'company.dossier.manage');
      }
    });
    expect((await screen.findByLabelText<HTMLInputElement>('Téléphone')).readOnly).toBe(true);
    expect(screen.queryByRole('button', { name: 'Remplacer' })).toBeNull();
  });
});

describe('sales reps and drivers', () => {
  it('leaves no trace of payroll for a company without it', async () => {
    const user = typist();
    open('/sales/reps');
    await user.click(await screen.findByRole('button', { name: 'Modifier, Lotfi Meziane' }));
    expect(await screen.findByLabelText('Compte Zaki (facultatif)')).toBeTruthy();
    expect(screen.queryByText(/Fiche de paie/)).toBeNull();
  });

  it('asks for an account before someone may drive', async () => {
    const user = typist();
    open('/sales/reps');
    await screen.findByText('Lotfi Meziane');
    await user.keyboard('{F3}');
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Nom et prénom'), 'Nabil Ferhat');
    await user.type(dialog.getByLabelText('Code'), 'c02');
    await user.click(dialog.getByRole('checkbox'));
    await user.click(dialog.getByRole('button', { name: 'Enregistrer' }));
    expect(await dialog.findByText(/choisissez son compte/)).toBeTruthy();
    await user.selectOptions(dialog.getByLabelText('Compte Zaki'), 'Nadia Ouali');
    await user.click(dialog.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Nabil Ferhat')).toBeTruthy();
    expect(screen.getByText('C02')).toBeTruthy();
  });

  it('takes someone archived off the list and finds them again', async () => {
    const user = typist();
    open('/sales/reps');
    await user.click(await screen.findByRole('button', { name: 'Modifier, Lotfi Meziane' }));
    await user.click(await screen.findByRole('button', { name: 'Archiver' }));
    await waitFor(() => {
      expect(screen.queryByText('Lotfi Meziane')).toBeNull();
    });
    await user.click(screen.getByRole('radio', { name: 'Avec les archivés' }));
    expect(await screen.findByText('Lotfi Meziane')).toBeTruthy();
  });

  it('gives a client to a seller', async () => {
    const user = typist();
    open('/clients/directory');
    await user.click(await screen.findByRole('link', { name: /El Yasmine/ }));
    const field = await screen.findByLabelText<HTMLSelectElement>('Vendeur');
    await user.selectOptions(field, 'Samir Haddad');
    await user.keyboard('{F9}');
    expect(await screen.findByText('Fiche enregistrée')).toBeTruthy();
  });
});
