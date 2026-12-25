import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { api } from '@zaki/contracts';
import { open, printed } from './helpers.js';

it('prints a payment receipt from the keyboard, and remembers the paper', async () => {
  const user = userEvent.setup();
  open('/treasury/payments');
  await user.click(await screen.findByRole('link', { name: /RC-\d+-001204/ }));
  await screen.findByRole('button', { name: /Imprimer/ });
  await user.keyboard('{Control>}p{/Control}');
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('radio', { name: 'Ticket 80 mm' }));
  await user.click(within(dialog).getByRole('radio', { name: 'العربية' }));
  await user.click(within(dialog).getByRole('button', { name: 'Imprimer' }));
  await waitFor(() => {
    expect(printed).toHaveBeenCalledWith(
      api.prints.payment,
      expect.objectContaining({ paper: 'THERMAL_80', locale: 'ar' }),
    );
  });
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  await user.keyboard('{Control>}p{/Control}');
  const again = await screen.findByRole('dialog');
  expect(within(again).getByRole<HTMLInputElement>('radio', { name: 'Ticket 80 mm' }).checked).toBe(
    true,
  );
});

it('validates and prints a draft with F9', async () => {
  printed.mockClear();
  const user = userEvent.setup();
  open('/sales/invoices');
  const [draft] = await screen.findAllByRole('link', { name: /BR-/ });
  if (!draft) throw new Error('No draft among the samples');
  await user.click(draft);
  await screen.findByRole('button', { name: /Valider et imprimer/ });
  await user.keyboard('{F9}');
  await waitFor(() => {
    expect(printed).toHaveBeenCalledWith(
      api.prints.salesDocument,
      expect.objectContaining({ paper: 'A4', locale: 'fr', opensDrawer: true }),
    );
  });
});
