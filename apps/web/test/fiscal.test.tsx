import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { algiersDate } from '@zaki/i18n';
import { describe, expect, it, vi } from 'vitest';
import { monthBefore } from '../src/shared/period.js';
import { open } from './helpers.js';

const today = algiersDate(new Date());
const last = monthBefore(today, 1);
const earlier = monthBefore(today, 2);
const thisYear = Number(today.slice(0, 4));

const panel = (title: string) => {
  const box = screen.getByRole('heading', { name: title }).closest('section');
  if (!box) throw new Error(`No box ${title}`);
  return within(box);
};

describe('the G50', () => {
  it('opens on the first month still to be sent, with its figures', async () => {
    open('/fiscal/g50');
    const sheet = await screen.findByRole('table', { name: /^G50/ });
    expect(within(sheet).getByRole('row', { name: /Total collecté/ }).textContent).toMatch(
      /216\s500,00/,
    );
    expect(screen.getByText(/^59\s957,00$/)).toBeTruthy();
    // What cannot be deducted is shown, but struck out.
    expect(
      within(sheet)
        .getByText(/^190\s000,00$/)
        .closest('s'),
    ).toBeTruthy();
  });

  it('is prepared, filed with its receipt, then frozen', async () => {
    const user = userEvent.setup();
    open(`/fiscal/g50/${last}`);
    await user.click(await screen.findByRole('button', { name: /Marquer comme prête/ }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /^Modifier/ })).toBeNull();
    });
    await user.click(await screen.findByRole('button', { name: /Enregistrer le dépôt/ }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Enregistrer le dépôt' }));
    expect(dialog.getByRole('alert').textContent).toBe('À remplir.');
    await user.type(dialog.getByLabelText('Numéro du reçu'), 'JBT-1');
    await user.click(dialog.getByRole('button', { name: 'Enregistrer le dépôt' }));
    expect(await screen.findByText('JBT-1')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: /Marquer comme prête/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Déclaration rectificative' }));
    await user.type(await screen.findByLabelText('Motif'), 'Facture oubliée');
    await user.click(screen.getByRole('button', { name: 'Ouvrir la rectificative' }));
    expect(await screen.findByText('Déclaration rectificative n° 1')).toBeTruthy();
  });

  it('cannot be marked ready while a check blocks it', async () => {
    open(`/fiscal/g50/${today.slice(0, 7)}`);
    expect(await screen.findByText('Le mois n’est pas terminé')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Marquer comme prête/ })).toBeNull();
  });

  it('takes the instalment Zaki cannot know', async () => {
    const user = userEvent.setup();
    open(`/fiscal/g50/${today.slice(0, 7)}`);
    await user.click(await screen.findByRole('button', { name: /^Modifier, Autre montant/ }));
    const field = await screen.findByLabelText('Montant');
    await user.clear(field);
    await user.type(field, '1 500,505');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(screen.getByText(/deux décimales au plus/)).toBeTruthy();
    await user.clear(field);
    await user.type(field, '1 500,50');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(await screen.findByText(/^1\s500,50$/)).toBeTruthy();
  });

  it('opens each figure to its documents, and comes back with Escape', async () => {
    const user = userEvent.setup();
    open(`/fiscal/g50/${earlier}`);
    await user.click(await screen.findByRole('link', { name: 'Pièces, Ventes à 19 %' }));
    expect(await screen.findByRole('heading', { name: 'Ventes à 19 %' })).toBeTruthy();
    await screen.findAllByRole('link', { name: /^FAC-/ });
    await user.click(screen.getByRole('radio', { name: 'Avoirs' }));
    await waitFor(() => {
      expect(screen.queryByRole('link', { name: /^FAC-/ })).toBeNull();
    });
    expect(screen.getByRole('link', { name: /^AV-/ })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(window.location.pathname).toBe(`/fiscal/g50/${earlier}`);
  });
});

describe('the État 104', () => {
  it('shows what is wrong on each client and refuses to export until it is right', async () => {
    const user = userEvent.setup();
    const save = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const { requests } = open(`/fiscal/etat-104/${thisYear}`);
    expect(await screen.findByText('NIF manquant')).toBeTruthy();
    await user.click(await screen.findByRole('button', { name: /Exporter en Excel/ }));
    expect(await screen.findByText(/Export bloqué : 1 ligne/)).toBeTruthy();
    expect(requests.some(({ url }) => url.includes('/export'))).toBe(false);
    // The lines to correct are now the only ones.
    await waitFor(() => {
      expect(screen.getAllByRole('link', { name: /EURL|SARL/ })).toHaveLength(1);
    });
    expect(save).not.toHaveBeenCalled();
    save.mockRestore();
  });

  it('downloads the file of a year in order', async () => {
    const user = userEvent.setup();
    const names: string[] = [];
    const save = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }),
    );
    open(`/fiscal/etat-104/${thisYear - 1}`);
    await screen.findAllByRole('link', { name: /EURL|SARL/ });
    await user.click(await screen.findByRole('button', { name: /Exporter en Excel/ }));
    await waitFor(() => {
      expect(names).toEqual([`etat-104-${thisYear - 1}.xlsx`]);
    });
    save.mockRestore();
  });
});

it('shows the monthly statement of the suppliers', async () => {
  const user = userEvent.setup();
  open('/fiscal/statements');
  await user.click(await screen.findByRole('radio', { name: 'Fournisseurs' }));
  await waitFor(() => {
    expect(window.location.pathname).toBe(`/fiscal/statements/suppliers/${last}`);
  });
  expect(await screen.findByRole('link', { name: /Conserverie du Tell/ })).toBeTruthy();
  expect(screen.queryByRole('columnheader', { name: 'RC' })).toBeNull();
});

describe('the proof', () => {
  it('checks every chain on demand', async () => {
    const user = userEvent.setup();
    open('/fiscal/integrity');
    expect(await screen.findByText('Aucun enregistrement n’a été modifié')).toBeTruthy();
    await user.click(await screen.findByRole('button', { name: /Tout vérifier maintenant/ }));
    expect(await screen.findByText('Contrôle terminé, aucune anomalie.')).toBeTruthy();
    expect(await screen.findAllByText('Karim Benali', { selector: 'td bdi' })).toHaveLength(2);
  });

  it('hands over the commitment signed by the publisher', async () => {
    const user = userEvent.setup();
    const names: string[] = [];
    const save = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }),
    );
    open('/fiscal/integrity');
    const button = { name: 'Télécharger l’engagement de la version 1.0.0' };
    await user.click(await screen.findByRole('button', button));
    await waitFor(() => {
      expect(names).toEqual(['engagement-zaki-1.0.0.pdf']);
    });
    save.mockRestore();
  });

  it('finds a printed document by its hash', async () => {
    const user = userEvent.setup();
    open('/fiscal/integrity');
    const field = await screen.findByLabelText('Empreinte');
    await user.type(field, 'abc{Enter}');
    expect(await screen.findByText(/au moins 16 caractères/)).toBeTruthy();
    await user.clear(field);
    await user.type(field, `${'b'.repeat(64)}{Enter}`);
    expect(await screen.findByText('Empreinte inconnue')).toBeTruthy();
    await user.clear(field);
    await user.type(field, 'A1B2 c3d4 e5f6 0718{Enter}');
    expect(await screen.findByText(/^FAC-/)).toBeTruthy();
  });

  it('builds a pack for the inspector and shows its fingerprint once ready', async () => {
    const user = userEvent.setup();
    open('/fiscal/dgi-export');
    await user.click(await screen.findByRole('button', { name: /Nouveau dossier/ }));
    await user.click(await screen.findByRole('radio', { name: String(thisYear) }));
    await user.click(screen.getByRole('button', { name: 'Préparer le dossier' }));
    expect(await screen.findByText('En attente')).toBeTruthy();
    await waitFor(
      () => {
        expect(screen.getAllByRole('button', { name: /Télécharger/ })).toHaveLength(2);
      },
      { timeout: 6000 },
    );
  });
});

it('sets the share of TVA to deduct', async () => {
  const user = userEvent.setup();
  open('/fiscal/rates');
  await user.click(await screen.findByRole('button', { name: 'Fixer la part' }));
  const field = await screen.findByLabelText('Part déductible, en pour cent');
  await user.clear(field);
  await user.type(field, '95');
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => {
    expect(panel(`Prorata de TVA, ${thisYear}`).getByText(/^95\s%$/)).toBeTruthy();
  });
});

it('hides the returns from someone who may not read them', async () => {
  open('/', (state) => {
    for (const dossier of state.me?.dossiers ?? []) {
      dossier.permissions = dossier.permissions.filter((key) => !/^(fiscal|audit)\./.test(key));
    }
  });
  await screen.findByRole('navigation', { name: 'Menu principal' });
  expect(document.querySelector('a[href="/fiscal/g50"]')).toBeNull();
  expect(document.querySelector('a[href="/fiscal/dgi-export"]')).toBeNull();
});
