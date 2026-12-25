// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EntryGrid, useCellFocus, type EntryColumn } from './entry-grid.js';
import { Highlight, Lookup } from './lookup.js';
import { LocaleProvider } from './locale.js';

// jsdom does not lay anything out.
Element.prototype.scrollIntoView = () => undefined;
afterEach(cleanup);

interface Item {
  id: string;
  name: string;
  quantity: string;
  price: string;
}

function Harness({ commits }: { commits: (text: string) => void }) {
  const [rows, setRows] = useState<Item[]>([
    { id: 'a', name: 'Café', quantity: '10', price: '5640' },
    { id: 'b', name: 'Tomate', quantity: '25', price: '3180' },
  ]);
  const { container, focusCell } = useCellFocus();
  const set = (row: Item, field: 'quantity' | 'price') => (typed: string) => {
    commits(`${row.id}.${field}=${typed}`);
    if (!/^\d+$/.test(typed)) return false;
    setRows((all) => all.map((one) => (one.id === row.id ? { ...one, [field]: typed } : one)));
    return true;
  };
  const amount = (field: 'quantity' | 'price'): EntryColumn<Item> => ({
    key: field,
    header: field,
    figure: true,
    cell: (row) => row[field],
    edit: {
      label: (row) => `${field} ${row.name}`,
      value: (row) => row[field],
      commit: (row, typed) => set(row, field)(typed),
      numeric: true,
    },
  });
  return (
    <EntryGrid
      label="Lignes"
      columns={[
        { key: 'name', header: 'name', cell: (row) => row.name },
        amount('quantity'),
        amount('price'),
      ]}
      rows={rows}
      rowKey={(row) => row.id}
      container={container}
      onRemove={(row) => {
        setRows((all) => all.filter((one) => one.id !== row.id));
      }}
      onEnd={() => {
        const id = `new${rows.length}`;
        setRows((all) => [...all, { id, name: id, quantity: '1', price: '0' }]);
        focusCell(id, 'quantity');
      }}
    />
  );
}
const focused = () => document.activeElement?.getAttribute('aria-label');

it('fills a document with Enter alone, and confirms each value once', async () => {
  const commits = vi.fn();
  const user = userEvent.setup();
  render(<Harness commits={commits} />);
  await user.click(screen.getByLabelText('quantity Café'));
  await user.keyboard('12{Enter}');
  expect(focused()).toBe('price Café');
  await user.keyboard('{Enter}');
  expect(focused()).toBe('quantity Tomate');
  await user.keyboard('{Enter}3200{Enter}');
  // The last cell adds a line and puts the cursor in it.
  expect(focused()).toBe('quantity new2');
  expect(commits.mock.calls.flat()).toEqual(['a.quantity=12', 'b.price=3200']);
});

it('passes over a line with nothing to type, such as free goods', async () => {
  const end = vi.fn();
  const lists = vi.fn();
  const free = { id: 'free', name: 'Offert' };
  function Bonus() {
    const { container } = useCellFocus();
    return (
      <EntryGrid
        label="Lignes"
        columns={[
          {
            key: 'depot',
            header: 'depot',
            cell: () => 'D1',
            pick: { label: () => 'd', open: lists },
          },
          {
            key: 'quantity',
            header: 'quantity',
            cell: () => '1',
            edit: {
              label: (row: typeof free) => `quantity ${row.name}`,
              value: () => '1',
              commit: () => true,
              enabled: (row) => row.id !== 'free',
            },
          },
        ]}
        rows={[{ id: 'paid', name: 'Payé' }, free]}
        rowKey={(row) => row.id}
        container={container}
        onEnd={end}
      />
    );
  }
  render(<Bonus />);
  const user = userEvent.setup();
  await user.click(screen.getByLabelText('quantity Payé'));
  await user.keyboard('{Enter}');
  expect(end).toHaveBeenCalledOnce();
  await user.keyboard('{Enter}');
  expect(lists).not.toHaveBeenCalled();
});

it('keeps a wrong value in its cell, and Escape brings the old one back', async () => {
  const user = userEvent.setup();
  render(<Harness commits={vi.fn()} />);
  const cell = screen.getByLabelText<HTMLInputElement>('quantity Café');
  await user.click(cell);
  await user.keyboard('12x{Enter}');
  expect(focused()).toBe('quantity Café');
  expect(cell.getAttribute('aria-invalid')).toBe('true');
  await user.keyboard('{Escape}');
  expect(cell.value).toBe('10');
});

it('removes a line with Delete, but only before anything is typed', async () => {
  const user = userEvent.setup();
  render(<Harness commits={vi.fn()} />);
  await user.click(screen.getByLabelText('quantity Café'));
  await user.keyboard('5{Delete}');
  expect(screen.getByText('Café')).toBeTruthy();
  await user.keyboard('{Enter}{Delete}');
  expect(screen.queryByText('Café')).toBeNull();
  expect(focused()).toBe('price Tomate');
});

it('moves up and down in the same column', async () => {
  const user = userEvent.setup();
  render(<Harness commits={vi.fn()} />);
  await user.click(screen.getByLabelText('price Café'));
  await user.keyboard('{ArrowDown}');
  expect(focused()).toBe('price Tomate');
  await user.keyboard('{ArrowUp}');
  expect(focused()).toBe('price Café');
});

it('finds, moves and chooses in a search list without the mouse', async () => {
  const chosen = vi.fn();
  function Search({ loading }: { loading: boolean }) {
    const [typed, setTyped] = useState('');
    return (
      <LocaleProvider locale="fr" onChange={vi.fn()}>
        <Lookup
          label="Article"
          typed={typed}
          onType={setTyped}
          items={typed ? ['Tomate 400', 'Tomate 800'] : undefined}
          itemKey={(item) => item}
          columns={[
            {
              key: 'n',
              header: 'n',
              width: '1fr',
              cell: (item, q) => <Highlight text={item} query={q} />,
            },
          ]}
          onChoose={chosen}
          loading={loading}
          empty="Rien"
        />
      </LocaleProvider>
    );
  }
  const user = userEvent.setup();
  const { rerender } = render(<Search loading />);
  await user.click(screen.getByRole('combobox'));
  await user.keyboard('tom{ArrowDown}{Enter}');
  // While the list is being refreshed, Enter does not take a stale match.
  expect(chosen).not.toHaveBeenCalled();
  rerender(<Search loading={false} />);
  await user.keyboard('{Enter}');
  expect(chosen).toHaveBeenCalledWith('Tomate 800');
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('option')).toBeNull();
});

it('marks what was typed, whatever the accents', () => {
  const { container } = render(<Highlight text="Café moulu 250 g" query="CAFE mou" />);
  expect([...container.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual([
    'Café',
    'mou',
  ]);
});

describe('Lookup in a hurry', () => {
  const list = (loading: boolean, onChoose: (item: string) => void) => (
    <LocaleProvider locale="fr" onChange={() => undefined}>
      <Lookup
        label="find"
        typed="to"
        onType={() => undefined}
        items={loading ? ['stale'] : ['tomate', 'topping']}
        loading={loading}
        itemKey={(item) => item}
        columns={[{ key: 'name', header: '', cell: (item) => item, width: '1fr' }]}
        onChoose={onChoose}
        empty=""
      />
    </LocaleProvider>
  );
  it('takes the right first match when Enter came before the answer', async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    const view = render(list(true, onChoose));
    await user.click(screen.getByRole('combobox'));
    await user.keyboard('{Enter}');
    expect(onChoose).not.toHaveBeenCalled();
    view.rerender(list(false, onChoose));
    expect(onChoose).toHaveBeenCalledExactlyOnceWith('tomate');
  });
});
