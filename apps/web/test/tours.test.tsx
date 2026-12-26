import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { makeSnapshot } from '@zaki/ui/testing';
import { open } from './helpers.js';

const person = () => userEvent.setup({ delay: 60 });
const row = async (plate: string) => {
  const line = (await screen.findAllByText(plate)).map((item) => item.closest('tr')).find(Boolean);
  if (!line) throw new Error(`No row for ${plate}`);
  return line;
};

describe('today’s tours', () => {
  it('say how far each van is and what is left to look at', async () => {
    open('/tours/today');
    const line = await row('01234-124-16');
    expect(within(line).getByRole('img', { name: '4 visites sur 6' })).toBeTruthy();
    expect(await screen.findByText('Marchandise reprise : avoir à établir')).toBeTruthy();
    expect(await screen.findByText(/d’un autre jour n’est pas rapproché/)).toBeTruthy();
  });

  it('are absent from a company without vans', async () => {
    open('/tours/today', (state) => {
      state.rights = makeSnapshot({ modules: ['wholesale_core'] });
    });
    expect(await screen.findByText('Page introuvable')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Tournées' })).toBeNull();
  });
});

it('names the client who will not be able to buy, before the van leaves', async () => {
  const user = person();
  open('/tours/today');
  await user.click(await screen.findByRole('link', { name: /03390-123-35/ }));
  expect(
    await screen.findByText('1 client du secteur ne pourra pas acheter au camion'),
  ).toBeTruthy();
  const link = screen.getByRole('link', { name: 'SARL Marché du Port' });
  expect(link.getAttribute('href')).toMatch(/^\/clients\/directory\/.+back=%2Ftours%2Ftoday/);
});

it('does not load a van that could sell nothing, and leads to the missing authorisation', async () => {
  // jsdom has no object URLs, and the company page shows a logo.
  URL.createObjectURL = () => 'blob:sample';
  URL.revokeObjectURL = () => undefined;
  const user = person();
  open('/settings/company');
  await user.clear(await screen.findByLabelText('N° d’autorisation'));
  await user.clear(screen.getByLabelText('Date de l’autorisation'));
  await user.keyboard('{Tab}{F9}');
  await screen.findByText('Société enregistrée.');
  await user.click(screen.getByRole('link', { name: 'Tournées' }));
  await user.click(await screen.findByRole('link', { name: 'Tournées du jour' }));
  await user.click(await screen.findByRole('link', { name: /03390-123-35/ }));
  expect(await screen.findByText('Aucune vente possible au camion')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: /Charger/ }));
  await screen.findByRole('heading', { name: /Bon de chargement/ });
  const link = await screen.findByRole('link', { name: 'Ouvrir la fiche société' });
  expect(link.getAttribute('href')).toBe('/settings/company');
  expect(screen.queryByRole('button', { name: /F9/ })).toBeNull();
});

it('loads a planned van without the mouse, from its usual slip or line by line', async () => {
  const user = person();
  const { requests } = open('/tours/loadings');
  await user.click(await screen.findByRole('link', { name: /03390-123-35/ }));
  await screen.findByRole('heading', { name: /Bon de chargement/ });
  await user.click(screen.getByPlaceholderText(/Produit|Désignation|article/i));
  await user.keyboard('caf{Enter}');
  await waitFor(() => {
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Quantité, CAF/);
  });
  await user.keyboard('12{Enter}');
  await user.keyboard('{F9}');
  expect(await screen.findByText('En attente du comptage par le chauffeur.')).toBeTruthy();
  expect(requests.some(({ url }) => url.endsWith('/load'))).toBe(true);
});

it('sends no count of a van without its cash, and marks the empty field', async () => {
  const user = person();
  const { requests } = open('/tours/reconciliations');
  await user.click(await screen.findByRole('link', { name: /05871-119-09/ }));
  await user.type(await screen.findByLabelText(/Explication/), 'Deux colis cassés');
  const cash = screen.getByLabelText('Espèces comptées');
  await user.clear(cash);
  await user.keyboard('{F9}');
  await waitFor(() => {
    expect(cash.getAttribute('aria-invalid')).toBe('true');
  });
  expect(screen.getByText('À remplir.')).toBeTruthy();
  expect(requests.some(({ url }) => url.endsWith('/reconcile'))).toBe(false);
});

it('closes a van with a gap only once somebody explains it', async () => {
  const user = person();
  const { requests } = open('/tours/reconciliations');
  await user.click(await screen.findByRole('link', { name: /05871-119-09/ }));
  expect(await screen.findByText('1 produit ne tombe pas juste.')).toBeTruthy();
  await user.keyboard('{F9}');
  expect(await screen.findByText('À remplir.')).toBeTruthy();
  expect(requests.some(({ url }) => url.endsWith('/reconcile'))).toBe(false);
  await user.type(screen.getByLabelText(/Explication/), 'Deux colis cassés');
  await user.keyboard('{F9}');
  expect(await screen.findByText(/rapprochée, le camion est vide/)).toBeTruthy();
});

it('says that a cancelled tour was cancelled, not that its sector is empty', async () => {
  const user = person();
  open('/tours/today');
  await user.click(await screen.findByRole('button', { name: /Nouvelle tournée/ }));
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByRole('option', { name: /05871-119-09/ });
  await user.selectOptions(within(dialog).getByLabelText('Camion'), '05871-119-09, Hilux');
  await user.click(within(dialog).getByRole('button', { name: 'Créer la tournée' }));
  await user.click(await screen.findByRole('button', { name: 'Annuler la tournée' }));
  const sure = await screen.findByRole('dialog');
  await user.click(within(sure).getByRole('button', { name: /Annuler la tournée/ }));
  expect(await screen.findByText('Cette tournée a été annulée avant le départ.')).toBeTruthy();
});

it('gives a van without a phone a code to type once', async () => {
  const user = person();
  open('/tours/vans');
  const line = await row('00462-122-16');
  await user.click(within(line).getByRole('button', { name: 'Téléphone' }));
  await user.click(await screen.findByRole('button', { name: 'Retirer le téléphone' }));
  await user.type(await screen.findByRole('textbox'), 'Écran cassé');
  await user.click(screen.getByRole('button', { name: 'Retirer le téléphone' }));
  await user.click(await screen.findByRole('button', { name: 'Donner un code' }));
  expect(await screen.findByText('7KQ4M HX29P')).toBeTruthy();
});

it('starts a sector on its code, and F4 goes to the clients from any field', async () => {
  const user = userEvent.setup();
  await open('/tours/vans/routes/new');
  const code = await screen.findByRole('textbox', { name: 'Code' });
  expect(document.activeElement).toBe(code);
  await user.keyboard('S01{F4}');
  expect(document.activeElement).toBe(screen.getByRole('combobox', { name: /NIF/ }));
});
