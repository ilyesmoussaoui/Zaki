import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Dialog } from './dialog.js';
import { LocaleProvider } from './locale.js';
import { ShortcutProvider } from './keyboard/shortcuts.js';

// jsdom has no modal dialogs.
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
afterEach(cleanup);

it('never submits the form of the page it was opened from', () => {
  const page = vi.fn();
  const dialog = vi.fn();
  render(
    <LocaleProvider locale="fr" onChange={() => undefined}>
      <ShortcutProvider>
        <form onSubmit={page}>
          <Dialog
            title="Mot de passe"
            onClose={() => undefined}
            onSubmit={dialog}
            footer={<button type="submit">Fermer</button>}
          >
            texte
          </Dialog>
        </form>
      </ShortcutProvider>
    </LocaleProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Fermer' }));
  expect(dialog).toHaveBeenCalledOnce();
  expect(page).not.toHaveBeenCalled();
});
