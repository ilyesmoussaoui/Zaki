import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { open } from './helpers.js';

const names = () =>
  screen
    .getAllByRole('button', { name: /^Modifier «/ })
    .map((button) => /« (.*) »/.exec(button.getAttribute('aria-label') ?? '')?.[1]);

describe('custom fields', () => {
  it('adds a list of choices, and shows it in the form at once', async () => {
    const user = userEvent.setup();
    open('/settings/fields');
    await screen.findByRole('button', { name: 'Modifier « Conservation »' });
    await user.keyboard('{F3}');
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Nom en français'), 'Palette');
    await user.type(dialog.getByLabelText('Nom en arabe'), 'منصة');
    await user.selectOptions(dialog.getByLabelText('Que va-t-on y saisir ?'), 'SELECT');
    const save = dialog.getByRole('button', { name: 'Enregistrer' });
    await user.click(save);
    expect(dialog.getByText('Ajoutez au moins un choix.')).toBeTruthy();
    await user.type(dialog.getByLabelText('Choix 1 en français'), 'Europe');
    await user.click(save);
    // The Arabic name is missing, and the empty second line does not count.
    expect(dialog.getAllByText('À remplir.')).toHaveLength(1);
    await user.type(dialog.getByLabelText('Choix 1 en arabe'), 'أوروبا');
    await user.click(save);
    expect(await screen.findByRole('option', { name: 'Europe' })).toBeTruthy();
    expect(names()).toEqual([
      'Conservation',
      'Allée et rayonnage',
      'Poids du carton (kg)',
      'Palette',
    ]);
  });

  it('moves, retires and restores a field', async () => {
    const user = userEvent.setup();
    open('/settings/fields');
    await user.click(
      await screen.findByRole('button', { name: 'Descendre « Allée et rayonnage »' }),
    );
    await waitFor(() => {
      expect(names()[2]).toBe('Allée et rayonnage');
    });
    await user.click(screen.getByRole('button', { name: 'Modifier « Conservation »' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Retirer' }),
    );
    await waitFor(() => {
      expect(names()).not.toContain('Conservation');
    });
    const [restore] = await screen.findAllByRole('button', { name: 'Rétablir' });
    if (!restore) throw new Error('Nothing to restore');
    await user.click(restore);
    await waitFor(() => {
      expect(names()).toContain('Conservation');
    });
  });

  it('are on the product form, checked before it is sent', async () => {
    const user = userEvent.setup();
    const { requests } = open('/stock/products/new');
    const weight = await screen.findByLabelText<HTMLInputElement>(/Poids du carton/);
    expect(screen.getByLabelText<HTMLSelectElement>('Conservation').value).toBe('ambiante');
    await user.type(weight, '80,5');
    await user.keyboard('{F9}');
    expect(weight.getAttribute('aria-invalid')).toBe('true');
    expect(requests.some(({ url }) => url.endsWith('/api/v1/products'))).toBe(false);
  });

  it('open the details of an invoice that cannot be validated without one', async () => {
    const user = userEvent.setup({ delay: 60 });
    open('/sales/invoices');
    const answer = globalThis.fetch;
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) =>
      input.endsWith('/validate')
        ? Promise.resolve(
            Response.json(
              {
                ...{ type: 'urn:zaki:problem:request.invalid', status: 400 },
                code: 'request.invalid',
                fields: [{ path: 'customFields.quai', code: 'required' }],
              },
              { status: 400, headers: { 'content-type': 'application/problem+json' } },
            ),
          )
        : answer(input, init),
    );
    const [draft] = await within(await screen.findByRole('table')).findAllByRole('link');
    if (!draft) throw new Error('No draft');
    await user.click(draft);
    await screen.findByRole('combobox', { name: /Référence, désignation/ });
    await user.click(screen.getByRole('radio', { name: 'À crédit' }));
    await user.keyboard('{F9}');
    const dock = await screen.findByLabelText(/Quai de chargement/);
    expect(dock.getAttribute('aria-invalid')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('leave no trace when the company did not buy them', async () => {
    const { requests } = open('/stock/products/new', (state) => {
      state.rights = {
        ...state.rights,
        flags: { ...state.rights.flags, enable_custom_fields: false },
      };
    });
    await screen.findByLabelText('Code douanier (SH)');
    expect(screen.queryByLabelText('Conservation')).toBeNull();
    expect(requests.some(({ url }) => url.includes('custom-fields'))).toBe(false);
  });
});

describe('print templates', () => {
  it('names what is wrong, and publishes only a layout that is right', async () => {
    const user = userEvent.setup();
    open('/settings/templates');
    await user.click(await screen.findByRole('link', { name: 'Personnaliser : Facture, A5' }));
    const code = await screen.findByRole<HTMLTextAreaElement>('textbox', {
      name: 'Contenu (HTML)',
    });
    const frame = await screen.findByTitle<HTMLIFrameElement>('Aperçu sur un document inventé');
    // Written by a customer: it may run and reach nothing.
    expect(frame.getAttribute('sandbox')).toBe('');

    const right = code.value;
    await user.clear(code);
    await user.click(code);
    await user.paste(`<script>x</script>\n${right}`);
    expect(await screen.findByText(/La balise .*script.* n’est pas autorisée/)).toBeTruthy();
    await user.keyboard('{F9}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(code.selectionStart).toBe(0);

    await user.clear(code);
    await user.click(code);
    await user.paste(right.replace('{{buyer.nif}}', ''));
    expect(await screen.findByText(/La loi exige .*buyer\.nif/)).toBeTruthy();

    await user.clear(code);
    await user.click(code);
    await user.paste(`${right}\n<p>Merci</p>`);
    await waitFor(() => {
      expect(screen.queryByText(/à corriger avant de publier/)).toBeNull();
    });
    await user.keyboard('{F9}');
    const dialog = within(await screen.findByRole('dialog'));
    const name = dialog.getByLabelText('Nom du modèle');
    await user.clear(name);
    await user.type(name, 'Petit format');
    await user.click(dialog.getByRole('button', { name: 'Publier' }));
    expect(await screen.findByRole('heading', { name: 'Petit format' })).toBeTruthy();
    expect(screen.getByText('Utilisé par défaut')).toBeTruthy();
  });

  it('asks before losing what was not published', async () => {
    const user = userEvent.setup();
    open('/settings/templates/new?kind=BL&paper=A4');
    const code = await screen.findByRole('textbox', { name: 'Contenu (HTML)' });
    await user.click(code);
    await user.paste('<p>x</p>');
    await user.keyboard('{Escape}');
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Quitter' }),
    );
    expect(await screen.findByRole('link', { name: 'Facture Tell Négoce' })).toBeTruthy();
  });
});
