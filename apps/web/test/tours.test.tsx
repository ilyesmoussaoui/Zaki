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
