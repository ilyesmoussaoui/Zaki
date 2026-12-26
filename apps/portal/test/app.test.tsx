import { portal } from '@zaki/contracts';
import { createMockFetch, MockProblem, route, type MockRoute } from '@zaki/ui/testing';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockRoutes } from '../mock/install.js';
import { price } from '../mock/shop.js';
import { App } from '../src/app.js';
import { BASE, PAGES } from '../src/place.js';

const { portalOrders: orders } = portal;
const CART = 'zaki.portal.cart/tell-negoce/01/+213550123456';
const TOKEN = `${'a'.repeat(22)}.${'b'.repeat(43)}`;

function open(path: string, routes: readonly MockRoute[] = mockRoutes()) {
  window.history.replaceState(null, '', `${BASE}${path}`);
  vi.stubGlobal('fetch', createMockFetch(routes));
  render(<App />);
  return userEvent.setup();
}
afterEach(() => {
  vi.unstubAllGlobals();
});
const quantity = async (name: string) =>
  (await screen.findAllByRole('textbox', { name: `Quantité : ${name}` }))[0]!;

describe('getting in', () => {
  it('opens on the supplier of the link, then on the price list', async () => {
    const user = open('/tell-negoce', mockRoutes({ signedIn: false }));
    expect(await screen.findByRole('heading', { name: 'Tell Négoce' })).toBeTruthy();
    await user.type(screen.getByLabelText('Téléphone ou e-mail'), '0550123456');
    await user.type(screen.getByLabelText('Mot de passe'), 'faux');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    await user.type(screen.getByLabelText('Mot de passe'), ' mais non');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByText('Vos habituels')).toBeTruthy();
    expect(window.location.pathname).toBe(`${BASE}${PAGES.shelf}`);
  });

  it('says so when the link names nobody', async () => {
    open('/personne', mockRoutes({ signedIn: false }));
    expect(await screen.findByText(/Aucun fournisseur à cette adresse/)).toBeTruthy();
  });

  it('warns before leaving one supplier for another', async () => {
    const other = mockRoutes();
    open('/tell-negoce/02', other);
    expect(await screen.findByText(/Vous êtes connecté chez Tell Négoce/)).toBeTruthy();
  });

  it('takes a password from an invitation, and leaves the code out of the address', async () => {
    const user = open(`/invitation#${TOKEN}`, mockRoutes({ signedIn: false }));
    await user.type(await screen.findByLabelText('Choisissez un mot de passe'), 'court');
    await user.click(screen.getByRole('button', { name: 'Ouvrir mon compte' }));
    expect(screen.getByText(/Trop court/)).toBeTruthy();
    await user.type(screen.getByLabelText('Choisissez un mot de passe'), ' mais assez');
    await user.type(screen.getByLabelText('Le même encore une fois'), 'court mais assez');
    await user.click(screen.getByRole('button', { name: 'Ouvrir mon compte' }));
    expect(await screen.findByText('Vos habituels')).toBeTruthy();
    expect(window.location.href).not.toContain(TOKEN);
  });
});

describe('ordering', () => {
  it('sends what the slip shows, once, and empties it', async () => {
    const sent: unknown[] = [];
    const routes = mockRoutes();
    const watched = [
      route(orders.place, async ({ body }) => {
        sent.push(body);
        const all = routes.find(({ endpoint }) => endpoint === orders.place);
        return (await all?.handle({ body } as never)) as never;
      }),
      ...routes,
    ];
    const user = open('/c', watched);
    await user.type(await quantity('Concentré de tomate 800 g'), '10');
    await waitFor(() => {
      expect(screen.getAllByText(/31\s800,00/).length).toBeGreaterThan(0);
    });
    await user.click(screen.getByRole('link', { name: 'Vérifier et envoyer' }));
    const send = await screen.findByRole('button', { name: 'Envoyer la commande' });
    await waitFor(() => {
      expect(send).toHaveProperty('disabled', false);
    });
    await user.click(send);
    expect(await screen.findByRole('heading', { name: 'Commande envoyée' })).toBeTruthy();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ expectedTotal: '37842.0000' });
    expect(localStorage.getItem(CART)).toBe('[]');
  });

  it('does not send below the smallest order', async () => {
    const user = open('/c');
    await user.type(await quantity('Eau minérale 1,5 L'), '1');
    await user.click(await screen.findByRole('link', { name: 'Vérifier et envoyer' }));
    expect(await screen.findByText(/Il manque 19\s832,00 DA HT/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Envoyer la commande' })).toHaveProperty(
      'disabled',
      true,
    );
  });

  it('keeps the slip and says why when a price changed meanwhile', async () => {
    const user = open('/c', [
      route(orders.place, () => {
        throw new MockProblem('portal.total_changed', { params: { expected: '1', actual: '2' } });
      }),
      ...mockRoutes(),
    ]);
    await user.type(await quantity('Concentré de tomate 800 g'), '10');
    await user.click(await screen.findByRole('link', { name: 'Vérifier et envoyer' }));
    const send = await screen.findByRole('button', { name: 'Envoyer la commande' });
    await waitFor(() => {
      expect(send).toHaveProperty('disabled', false);
    });
    await user.click(send);
    expect(await screen.findByText(/Un prix a changé/)).toBeTruthy();
    expect(localStorage.getItem(CART)).toContain('10');
  });

  it('offers to take out what is no longer sold', async () => {
    const gone = '00000000-0000-4000-8000-00000000dead';
    localStorage.setItem(
      CART,
      JSON.stringify([{ productId: gone, packagingId: gone, quantity: '2' }]),
    );
    const user = open('/c/panier', [
      route(orders.quote, ({ body }) => ({ ...price(body.lines), missingHt: null })),
      ...mockRoutes(),
    ]);
    await user.click(await screen.findByRole('button', { name: 'Les retirer' }));
    expect(await screen.findByText('Votre bon est vide.')).toBeTruthy();
  });

  it('shows prices and takes no quantity while ordering is closed', async () => {
    open('/c', mockRoutes({ ordering: 'CLOSED' }));
    expect(await screen.findByText(/commandes en ligne sont suspendues/)).toBeTruthy();
    expect(await quantity('Concentré de tomate 800 g')).toHaveProperty('disabled', true);
  });
});

describe('afterwards', () => {
  it('shows what the supplier changed, and why an order was refused', async () => {
    const user = open('/c/commandes');
    await user.click(await screen.findByRole('link', { name: /BC\/2026\/001204/ }));
    expect(await screen.findByText('demandé : 40')).toBeTruthy();
    expect(screen.getByText('Non retenus par votre fournisseur')).toBeTruthy();
    await user.click(screen.getByRole('link', { name: 'Toutes les commandes' }));
    await user.click(await screen.findByRole('link', { name: /P-3M8D/ }));
    expect(await screen.findByText(/rupture jusqu’au 5 janvier/)).toBeTruthy();
  });

  it('cancels an order only while nobody has answered', async () => {
    const user = open('/c/commandes');
    await user.click(await screen.findByRole('link', { name: /P-7K2Q/ }));
    await user.click(await screen.findByRole('button', { name: 'Annuler la commande' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Annuler la commande' }));
    expect(await screen.findByText('Vous avez annulé cette commande.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Annuler la commande' })).toBeNull();
  });

  it('has no account page for someone who may not see it', async () => {
    open('/c/compte', mockRoutes({ seesAccount: false }));
    expect(await screen.findByText('Vos habituels')).toBeTruthy();
    expect(screen.queryAllByRole('link', { name: 'Compte' })).toHaveLength(0);
  });

  it('returns to the sign-in page after leaving', async () => {
    const user = open('/c/reglages');
    await user.click(await screen.findByRole('button', { name: 'Se déconnecter' }));
    expect(await screen.findByRole('button', { name: 'Se connecter' })).toBeTruthy();
  });
});
