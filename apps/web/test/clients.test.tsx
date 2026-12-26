import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { open } from './helpers.js';

const seller = () => userEvent.setup({ delay: 60 });

describe('a client file', () => {
  it('is started from an invoice and comes back to it with the client chosen', async () => {
    const user = seller();
    open('/sales/invoices/new');
    await screen.findByRole('combobox', { name: /Nom, code/ });
    await user.keyboard('Epicerie Nour{Enter}');
    const field = await screen.findByLabelText<HTMLInputElement>('Nom ou raison sociale');
    expect(field.value).toBe('Epicerie Nour');
    await user.keyboard('{F9}');
    await waitFor(() => {
      expect(window.location.pathname).toBe('/sales/invoices/new');
    });
    expect(await screen.findByText('Epicerie Nour')).toBeTruthy();
    await waitFor(() => {
      expect(document.activeElement?.getAttribute('aria-label')).toMatch(/Référence, désignation/);
    });
  });

  it('sends only what was changed, and asks before losing it', async () => {
    const user = userEvent.setup();
    const { requests } = open('/clients/directory');
    await user.click(await screen.findByRole('link', { name: /El Yasmine/ }));
    const [phone] = await screen.findAllByLabelText('Téléphone');
    if (!phone) throw new Error('No phone');
    // Nothing to save yet.
    expect(screen.queryByRole('button', { name: /Enregistrer/ })).toBeNull();
    await user.clear(phone);
    await user.type(phone, '0661 00 00 00');
    await user.keyboard('{Escape}');
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Annuler' }));
    await user.keyboard('{F9}');
    expect(await screen.findByText('Fiche enregistrée')).toBeTruthy();
    expect(requests.filter(({ url }) => /clients\/[^/?]+$/.test(url)).length).toBeGreaterThan(1);
  });

  it('shows credit terms without letting everyone change them', async () => {
    const user = userEvent.setup();
    open('/clients/directory', (state) => {
      for (const dossier of state.me?.dossiers ?? []) {
        dossier.permissions = dossier.permissions.filter((key) => key !== 'sales.client.credit');
      }
    });
    await user.click(await screen.findByRole('link', { name: /El Yasmine/ }));
    expect((await screen.findByLabelText<HTMLInputElement>('Plafond de crédit')).readOnly).toBe(
      true,
    );
    expect(screen.queryByRole('button', { name: 'Bloquer le client' })).toBeNull();
  });
});

it('takes a client off the list of checks once both numbers are verified', async () => {
  const user = userEvent.setup();
  open('/clients/verifications');
  const row = (await screen.findByRole('link', { name: /Bab Ezzouar/ })).closest('tr');
  if (!row) throw new Error('No row');
  await user.click(within(row).getByRole('button', { name: 'Vérifier' }));
  await user.click(await screen.findByRole('button', { name: 'Noter la vérification' }));
  await waitFor(() => {
    expect(screen.queryByRole('link', { name: /Bab Ezzouar/ })).toBeNull();
  });
});

it('counts the deliveries still to invoice in what a client owes', async () => {
  const user = userEvent.setup();
  open('/clients/statements');
  const row = await screen.findByRole('link', { name: /Mitidja Distribution/ });
  expect(row.closest('[role=row], tr')?.textContent).toMatch(/418.200,00.*3.831.000,00/);
  await user.click(row);
  const line = (await screen.findByText('Livraisons à facturer')).parentElement;
  expect(line?.textContent).toMatch(/418.200,00/);
  // 3 412 800 of invoices, 418 200 of deliveries.
  const due = screen.getByText('Le client doit').parentElement;
  expect(due?.textContent).toMatch(/3.831.000,00/);
});
