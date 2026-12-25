import type { PermissionKey } from '@zaki/contracts';
import { makeSnapshot } from '@zaki/ui/testing';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { MockState } from '../mock/state.js';
import { internationalPhone } from '../src/owner/add-recipient.js';
import { parseTime } from '../src/owner/alert-settings.js';
import { open } from './helpers.js';

const without =
  (...keys: PermissionKey[]) =>
  (state: MockState) => {
    for (const dossier of state.me?.dossiers ?? []) {
      dossier.permissions = dossier.permissions.filter((key) => !keys.includes(key));
    }
  };
const text = () => document.body.textContent;

describe('without owner_alerts', () => {
  const off = (state: MockState) => {
    state.rights = makeSnapshot({ modules: ['wholesale_core'] });
  };
  it.each(['/owner', '/owner/dashboard', '/owner/alerts', '/owner/alerts/settings'])(
    'answers %s like any wrong address, and asks the server nothing',
    async (path) => {
      const { requests } = open(path, off);
      expect(await screen.findByRole('heading', { name: 'Page introuvable' })).toBeTruthy();
      expect(text()).not.toMatch(/Propriétaire|Alertes/);
      expect(requests.some(({ url }) => url.includes('/owner/'))).toBe(false);
    },
  );
});

describe('the board', () => {
  it('shows the evening, with links to what is behind', async () => {
    open('/owner/dashboard');
    expect(
      await screen.findByText('Meilleur jour depuis deux semaines.', { exact: false }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'SARL Hamma Distribution' })).toBeTruthy();
    expect(screen.getByText('Lots proches de l’expiration')).toBeTruthy();
    expect(screen.getByText('Chèques en portefeuille')).toBeTruthy();
    expect(screen.getAllByText('Ouvrir le document').length).toBe(1);
  });

  it('leaves out the subjects of modules and options that are off', async () => {
    open('/owner/dashboard', (state) => {
      state.rights = makeSnapshot({ modules: ['wholesale_core', 'owner_alerts'] });
    });
    await screen.findByText('Créances clients');
    expect(text()).not.toMatch(/Lots|lots|Chèque|chèque/);
  });

  it('is not in the menu of a person who may not read it', async () => {
    open('/owner/alerts', without('owner.dashboard.read'));
    await screen.findByRole('heading', { name: 'Alertes' });
    expect(screen.queryByText('Tableau de bord')).toBeNull();
  });
});

describe('alerts', () => {
  it('keeps the settings to those who decide them', async () => {
    open('/owner/alerts/settings', without('owner.alert.manage'));
    expect(await screen.findByText('Chèque impayé', { selector: 'li span' })).toBeTruthy();
    expect(window.location.pathname).toBe('/owner/alerts');
    expect(screen.queryByRole('link', { name: 'Réglages' })).toBeNull();
  });

  it('switches an alert off and changes its amount', async () => {
    const user = userEvent.setup();
    open('/owner/alerts/settings');
    const line = (await screen.findByText('Vente annulée')).closest('li');
    if (!line) throw new Error('No line');
    await user.click(within(line).getByRole('button', { name: /Régler/ }));
    const field = await screen.findByLabelText('Ne rien dire en dessous de');
    await user.clear(field);
    await user.type(field, '10 000');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(line.textContent).toMatch(/À partir de 10\s000,00 DA/);
    });
    await user.click(within(line).getByRole('switch'));
    await waitFor(() => {
      expect(within(line).getByRole('switch').getAttribute('aria-checked')).toBe('false');
    });
  });

  it('offers only what this installation can send with', async () => {
    open('/owner/alerts/settings', (state) => {
      state.rights = makeSnapshot({ modules: ['wholesale_core', 'owner_alerts'] });
    });
    expect(await screen.findByRole('button', { name: 'Ajouter un webhook' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /WhatsApp|un Telegram/ })).toBeNull();
    expect(text()).not.toMatch(/Chèque|Lots/);
  });

  it('adds a phone on WhatsApp with the code it receives', async () => {
    const user = userEvent.setup();
    open('/owner/alerts/settings');
    await user.click(await screen.findByRole('button', { name: 'Ajouter un WhatsApp' }));
    await user.type(screen.getByLabelText('Nom du destinataire'), 'Karim');
    await user.type(screen.getByLabelText('Numéro WhatsApp'), '0550 12 34 56');
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    await user.type(await screen.findByLabelText('Code reçu sur WhatsApp'), '000000');
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    await user.clear(screen.getByLabelText('Code reçu sur WhatsApp'));
    await user.type(screen.getByLabelText('Code reçu sur WhatsApp'), '482193');
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(screen.getByText('+213550123456')).toBeTruthy();
    expect(screen.queryByText('À confirmer')).toBeNull();
  });

  it('needs the right to see costs to add a recipient', async () => {
    open('/owner/alerts/settings', without('inventory.cost.read'));
    await screen.findByText('Destinataires');
    expect(await screen.findByText(/droit de voir les prix de revient/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Ajouter/ })).toBeNull();
  });
});

it('reads a time and a phone as people write them', () => {
  expect(['20:30', '20h30', '2030', ' 9:05 ', '24:00', '20:3', ''].map(parseTime)).toEqual([
    '20:30',
    '20:30',
    '20:30',
    '09:05',
    null,
    null,
    null,
  ]);
  expect(
    ['0550 12 34 56', '00213 550 123 456', '+33 6 12 34 56 78'].map(internationalPhone),
  ).toEqual(['+213550123456', '+213550123456', '+33612345678']);
});
