import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { PLANS } from '../mock/install.js';
import { open } from './helpers.js';

const start = (path: string) => {
  const session = open(path, (state) => {
    state.rights = PLANS['tout'] ?? state.rights;
  });
  return { ...session, user: userEvent.setup() };
};

describe('orders from the portal', () => {
  it('count in the menu, open as a BC, and are refused with a reason the client reads', async () => {
    const { user } = start('/portal/orders');
    const table = await screen.findByRole('table', { name: 'Commandes reçues' });
    expect(await screen.findByText('2 commandes en attente')).toBeTruthy();
    const [row] = await within(table).findAllByRole('link');
    expect(row?.getAttribute('href')).toContain('/sales/orders/');
    const [refuse] = screen.getAllByRole('button', { name: /Refuser la commande/ });
    if (!refuse) throw new Error('No order');
    await user.click(refuse);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Le client lira ce motif.')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Refuser' }));
    expect(within(dialog).getByText(/Trop court/)).toBeTruthy();
    await user.type(within(dialog).getByRole('textbox'), 'Rupture jusqu’à lundi');
    await user.click(within(dialog).getByRole('button', { name: 'Refuser' }));
    expect(await screen.findByText('1 commande en attente')).toBeTruthy();
  });

  it('say on the BC that a client waits for the answer', async () => {
    const { user } = start('/portal/orders');
    const table = await screen.findByRole('table', { name: 'Commandes reçues' });
    const [row] = await within(table).findAllByRole('link');
    if (!row) throw new Error('No order');
    await user.click(row);
    expect(await screen.findByText('Commandé par le client sur le portail.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refuser la commande' })).toBeTruthy();
  });

  it('leave nothing in the menu of a company without the portal', async () => {
    open('/');
    await screen.findByRole('navigation', { name: 'Menu principal' });
    expect(screen.queryByRole('link', { name: /Portail/ })).toBeNull();
  });
});

describe('access', () => {
  it('invites a person with a phone typed the Algerian way, and shows the link once', async () => {
    const { user } = start('/portal/access');
    await user.click(await screen.findByRole('button', { name: /Inviter une personne/ }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Créer l’invitation' }));
    expect(within(dialog).getByText('Choisissez le client.')).toBeTruthy();
    await user.type(within(dialog).getByRole('combobox'), 'Yasmine');
    await user.click(await within(dialog).findByRole('option', { name: /Yasmine/ }));
    await user.type(within(dialog).getByLabelText('Nom et prénom'), 'Lina Haddad');
    await user.type(within(dialog).getByLabelText('Téléphone'), '0555 10 20 30');
    await user.click(within(dialog).getByRole('button', { name: 'Créer l’invitation' }));
    expect(await screen.findByText('Invitation de Lina Haddad')).toBeTruthy();
    const whatsapp = screen.getByRole('link', { name: 'Envoyer par WhatsApp' });
    const address = new URL(whatsapp.getAttribute('href') ?? '');
    expect(address.pathname).toBe('/213555102030');
    expect(address.searchParams.get('text')).toMatch(/https:\/\/\S+\/portail\/invitation#\S+$/);
    await user.click(screen.getByRole('button', { name: 'C’est envoyé' }));
    expect(await screen.findByText('Lina Haddad')).toBeTruthy();
  });

  it('cuts an access', async () => {
    const { user } = start('/portal/access');
    await user.click(await screen.findByRole('button', { name: 'Modifier, Sofiane Kaci' }));
    await user.click(screen.getByRole('checkbox', { name: /Peut se connecter/ }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Accès coupé')).toBeTruthy();
  });
});

it('saves the settings of the portal', async () => {
  const { user } = start('/portal/settings');
  const minimum = await screen.findByLabelText('Commande minimale, HT');
  expect(minimum).toHaveProperty('value', '20000');
  await user.clear(minimum);
  await user.type(minimum, 'abc');
  await user.click(screen.getByRole('button', { name: /Enregistrer/ }));
  expect(screen.getByText('Format non reconnu.')).toBeTruthy();
  await user.clear(minimum);
  await user.type(minimum, '15 000');
  await user.click(screen.getByRole('checkbox', { name: 'Épicerie' }));
  await user.click(screen.getByRole('button', { name: /Enregistrer/ }));
  await waitFor(() => {
    expect(screen.getByLabelText('Commande minimale, HT')).toHaveProperty('value', '15000');
  });
  expect(await screen.findByText('Réglages enregistrés.')).toBeTruthy();
});
