import { screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { makeSnapshot } from '@zaki/ui/testing';
import { open } from './helpers.js';

const seller = () => userEvent.setup({ delay: 60 });
const rowOf = (text: RegExp | string) => {
  const row = screen.getByText(text).closest('tr');
  if (!row) throw new Error(`No row for ${String(text)}`);
  return row;
};

/** The newest count, still open. */
const openCurrent = async (user: UserEvent) => {
  const [first] = await screen.findAllByRole('link', { name: /\d{2}\/\d{2}\/\d{4}/ });
  if (!first) throw new Error('No count');
  await user.click(first);
};

describe('a count', () => {
  it('adds cartons and loose pieces up, and shows the difference at once', async () => {
    const user = seller();
    open('/stock/counts');
    await openCurrent(user);
    await screen.findByText('J2609');
    // One line for each lot. 1 800 expected of this one, in packs of 6.
    await user.click(within(rowOf('J2609')).getByLabelText(/Colis comptés/));
    await user.keyboard('299{Enter}4{Enter}');
    await waitFor(() => {
      expect(rowOf('J2609').textContent).toContain('-2');
    });
    expect(rowOf('J2612').textContent).not.toContain('-2');
  });

  it('is not validated while products are missing', async () => {
    const user = seller();
    open('/stock/counts');
    await openCurrent(user);
    await screen.findByText('J2609');
    await user.keyboard('{F9}');
    expect(await screen.findByText(/Il reste \d+ lignes à compter/)).toBeTruthy();
    expect(screen.queryByText('CAF-0250')).toBeNull();
  });
});

describe('a transfer', () => {
  it('is entered and shipped without the mouse', async () => {
    const user = seller();
    const { requests } = open('/stock/transfers/new');
    const to = await screen.findByLabelText('Arrivée');
    await waitFor(() => {
      expect(within(to).getAllByRole('option').length).toBeGreaterThan(1);
    });
    await user.selectOptions(to, 'Dépôt Blida');
    await user.keyboard('caf{Enter}');
    await waitFor(() => {
      expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Quantité, CAF/);
    });
    await user.keyboard('12{Enter}');
    await user.keyboard('{F9}');
    expect(await screen.findByText(/en route$/)).toBeTruthy();
    expect(requests.some(({ url }) => url.endsWith('/ship'))).toBe(true);
  });
});

it('hides depots, transfers and depot columns from a company with one warehouse', async () => {
  open('/stock/levels', (state) => {
    state.rights = makeSnapshot({ modules: ['wholesale_core'] });
  });
  await screen.findByText('CAF-0250');
  expect(screen.queryByRole('link', { name: 'Bons de transfert' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Dépôts' })).toBeNull();
});
