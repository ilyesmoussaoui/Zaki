import { findCatalogProblems } from '@zaki/i18n/testing';
import { makeSnapshot } from '@zaki/ui/testing';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { roles, session, users } from '../src/api.js';
import { sectionCombo } from '../src/shell/section-key.js';
import { messages } from '../src/messages.js';
import { codeOf } from '../src/screens/roles.js';
import { permits } from '../src/session.js';
import { open } from './helpers.js';

const menu = () => screen.findByRole('navigation', { name: 'Menu principal' });
const menuItems = async () =>
  within(await menu())
    .getAllByRole('link')
    .map((link) => link.textContent);
const essentiel = makeSnapshot({ modules: ['wholesale_core'] });

describe('a module that is off', () => {
  it('is nowhere: menu, contents, keys, search and address', async () => {
    const user = userEvent.setup();
    open('/', (state) => (state.rights = essentiel));
    expect(await menuItems()).toEqual([
      'Ventes',
      'Achats',
      'Stock',
      'Clients',
      'Trésorerie',
      'Fiscal',
      'Rapports',
    ]);
    expect(document.body.textContent).not.toMatch(
      /Lots|Tournées|Camions|Emballages|chèques|Propriétaire/,
    );
    // Absent, never greyed out.
    expect(document.querySelectorAll('[disabled], [aria-disabled=true]')).toHaveLength(0);

    await user.keyboard('{Control>}k{/Control}lots');
    expect(within(screen.getByRole('listbox')).queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText('Aucune page ne porte ce nom.')).toBeTruthy();
  });

  it('answers its old address like any wrong one', async () => {
    open('/stock/lots', (state) => (state.rights = essentiel));
    expect(await screen.findByRole('heading', { name: 'Page introuvable' })).toBeTruthy();
  });

  it('comes and goes in an open session as soon as an answer names a new revision', async () => {
    const user = userEvent.setup();
    const { state } = open('/', (initial) => (initial.rights = essentiel));
    expect(await menuItems()).not.toContain('Tournées');
    state.rights = makeSnapshot({ modules: ['wholesale_core', 'cash_van_dsd'], version: 2 });
    await user.click(screen.getByRole('link', { name: 'Karim Benali' }));
    await user.click(await screen.findByRole('link', { name: 'Utilisateurs' }));
    await waitFor(async () => {
      expect(await menuItems()).toContain('Tournées');
    });
  });
});

describe('rights', () => {
  it('hides settings pages the person may not open in this company', async () => {
    const user = userEvent.setup();
    const { requests, me } = open('/settings/account');
    await screen.findByRole('link', { name: 'Utilisateurs' });
    const blida = me.dossiers[1]?.id ?? '';
    await user.selectOptions(screen.getByRole('combobox', { name: 'Société ouverte' }), blida);
    await waitFor(() => {
      expect(screen.queryByRole('link', { name: 'Utilisateurs' })).toBeNull();
    });
    await user.click(screen.getAllByRole('radio', { name: 'عربي' })[0] ?? document.body);
    await waitFor(() => {
      expect(requests.at(-1)?.headers.get('x-dossier-id')).toBe(blida);
    });
  });

  it('follows permission, account state and support access', () => {
    const all = new Set(['auth.user.manage', 'auth.user.read'] as const);
    const active = makeSnapshot();
    expect(permits(users.create, active, all, false)).toBe(true);
    expect(permits(roles.create, active, all, false)).toBe(false);
    expect(permits(users.create, { ...active, lifecycle: 'READ_ONLY' }, all, false)).toBe(false);
    expect(permits(users.list, { ...active, lifecycle: 'READ_ONLY' }, all, false)).toBe(true);
    expect(permits(users.create, active, all, true)).toBe(false);
    expect(permits(session.changePassword, { ...active, lifecycle: 'ARCHIVED' }, all, false)).toBe(
      true,
    );
  });
});

describe('language', () => {
  it('switches the whole page to Arabic, right to left, at once', async () => {
    const user = userEvent.setup();
    const { state } = open('/');
    await menu();
    await user.click(screen.getByRole('radio', { name: 'عربي' }));
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toContain('ar');
    expect(screen.getByRole('navigation', { name: 'القائمة الرئيسية' })).toBeTruthy();
    await waitFor(() => {
      expect(state.me?.user.locale).toBe('ar');
    });
  });

  it('has every sentence in both languages', () => {
    expect(findCatalogProblems(messages)).toEqual([]);
  });
});

describe('keyboard', () => {
  it('opens sections and pages without a mouse', async () => {
    const user = userEvent.setup();
    open('/');
    await menu();
    await user.keyboard('{Alt>}3{/Alt}');
    expect(await screen.findByRole('heading', { name: 'Stock' })).toBeTruthy();
    await user.keyboard('{Control>}k{/Control}etat{ArrowDown}{Enter}');
    expect(window.location.pathname).toBe('/fiscal/etat-104');
  });

  it('gives the sections after the ninth a letter', () => {
    expect(sectionCombo({ key: 'owner' }, 8)).toBe('Alt+9');
    expect(sectionCombo({ key: 'owner' }, 11)).toBe('Alt+P');
  });

  it('receives a scan with no field selected', async () => {
    const user = userEvent.setup({ delay: null });
    open('/settings/workstation');
    await screen.findByText(/Rien reçu/);
    await user.keyboard('6130001234567{Enter}');
    expect(await screen.findByText('6130001234567')).toBeTruthy();
  });
});

describe('signing in', () => {
  const signIn = async (password: string) => {
    const user = userEvent.setup();
    const opened = open('/', (state) => (state.me = null));
    await user.type(await screen.findByLabelText('Code entreprise'), 'tell-negoce');
    await user.type(screen.getByLabelText('Identifiant'), 'karim');
    await user.type(screen.getByLabelText('Mot de passe'), `${password}{Enter}`);
    return { user, ...opened };
  };

  it('opens the menu and remembers the company code', async () => {
    await signIn('un bon mot de passe');
    await menu();
    expect(localStorage.getItem('zaki.tenant')).toBe('tell-negoce');
  });

  it('says how long a lockout lasts', async () => {
    await signIn('bloque');
    expect(await screen.findByText('Trop d’essais. Réessayez dans 9 minutes.')).toBeTruthy();
  });

  it('lets nothing through before a temporary password is replaced', async () => {
    const { user } = await signIn('provisoire');
    await screen.findByRole('heading', { name: 'Votre mot de passe' });
    expect(screen.queryByRole('navigation')).toBeNull();
    await user.type(screen.getByLabelText('Mot de passe provisoire'), 'provisoire');
    await user.type(screen.getByLabelText('Nouveau mot de passe'), 'azerty azerty{Enter}');
    expect(await screen.findByText(messages.fr['field.passwordCommon'])).toBeTruthy();
    await user.clear(screen.getByLabelText('Nouveau mot de passe'));
    await user.type(screen.getByLabelText('Nouveau mot de passe'), 'le camion part tôt{Enter}');
    await menu();
  });
});

describe('users and roles', () => {
  it('creates a user and shows the temporary password once', async () => {
    const user = userEvent.setup();
    const { state } = open('/settings/users');
    await screen.findByText('Nadia Ouali');
    await user.keyboard('{F3}');
    await user.type(screen.getByLabelText('Nom et prénom'), 'Lina Saadi');
    await user.type(screen.getByLabelText('Identifiant'), 'lina');
    await user.selectOptions(screen.getByLabelText('Rôle'), 'Caissier');
    await user.click(screen.getByRole('button', { name: 'Créer l’utilisateur' }));
    expect(await screen.findByRole('heading', { name: 'Mot de passe provisoire' })).toBeTruthy();
    expect(state.users.at(-1)).toMatchObject({ username: 'lina', status: 'INVITED' });
  });

  it('never offers to edit a role that Zaki supplies', async () => {
    open('/settings/roles');
    await screen.findByRole('button', { name: 'Copier' });
    expect(screen.queryByRole('button', { name: 'Modifier' })).toBeNull();
  });

  it('makes a code from a name', () => {
    expect(codeOf('Chef de dépôt n° 2')).toBe('CHEF_DE_DEPOT_N_2');
  });
});
