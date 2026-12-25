import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { open } from './helpers.js';

// In a file of its own: the sample drawer can be closed only once.
it('asks nothing about centimes that nobody can pay', async () => {
  const user = userEvent.setup({ delay: 20 });
  open('/treasury/closings');
  await screen.findByRole('button', { name: /Compter la caisse/ });
  await user.keyboard('{F9}');
  await user.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: /Caisse 1/ }),
  );
  const coins = await screen.findByLabelText('Nombre de 1 DA');
  // The drawer should hold 412 599,40.
  await user.type(screen.getByLabelText('Nombre de 2000 DA'), '206');
  await user.type(screen.getByLabelText('Nombre de 100 DA'), '5');
  await user.type(coins, '98');
  await screen.findByLabelText('Motif de l’écart');
  await user.clear(coins);
  await user.type(coins, '100');
  expect(await screen.findByText('Arrondi')).toBeTruthy();
  expect(screen.queryByLabelText('Motif de l’écart')).toBeNull();
  await user.keyboard('{F9}');
  await screen.findByText('Espèces comptées');
  expect(screen.getByText('Arrondi')).toBeTruthy();
});
