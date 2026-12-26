import { makeSnapshot } from '@zaki/ui/testing';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { api, ApiError, createClient, type ApiClient } from '@zaki/contracts';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { algiersDate } from '@zaki/i18n';
import { DOCUMENTS } from '../mock/sales.js';
import { monthBefore } from '../src/shared/period.js';
import { DraftStore, newKey, lacksPrice } from '../src/sales/draft.js';
import { open } from './helpers.js';

const essentiel = makeSnapshot({ modules: ['wholesale_core'] });
/** Hands, not a scanner: keys as close together as a scanner's would be read as a barcode. */
const seller = () => userEvent.setup({ delay: 60 });
const grid = () => screen.findByRole('table', { name: 'Lignes du document' });
const cell = (label: string) => screen.findByLabelText<HTMLInputElement>(label);
const products = () => screen.getByRole('combobox', { name: /Référence, désignation/ });

/** Opens a blank invoice and picks the client, as a seller would: with the keyboard alone. */
async function blankInvoice(change?: Parameters<typeof open>[1]) {
  const user = seller();
  const opened = open('/sales/invoices', change);
  await screen.findByRole('heading', { name: 'Factures' });
  await user.keyboard('{F3}');
  await screen.findByRole('combobox', { name: /Nom, code/ });
  await user.keyboard('yasmine');
  await screen.findByRole('option', { name: /El Yasmine/ });
  await user.keyboard('{Enter}');
  await waitFor(() => {
    expect(document.activeElement).toBe(products());
  });
  return { user, ...opened };
}
async function addProduct(user: ReturnType<typeof userEvent.setup>, sku: string) {
  await user.keyboard(sku);
  await screen.findByRole('option', { name: new RegExp(sku, 'i') });
  await user.keyboard('{Enter}');
}

describe('an invoice without a mouse', () => {
  it('goes from the client to a validated and paid document', async () => {
    const { user } = await blankInvoice();
    await addProduct(user, 'COU-1000');
    const quantity = await cell('Quantité, COU-1000');
    await waitFor(() => {
      expect(document.activeElement).toBe(quantity);
    });
    await user.keyboard('30{Enter}{Enter}{Enter}');
    // After the last cell, the next line is ready for typing.
    expect(document.activeElement).toBe(products());
    expect(await within(await grid()).findByText('37 500,00')).toBeTruthy();
    // Saved by itself, under its own address, without the cursor moving.
    await waitFor(() => {
      expect(window.location.pathname).toMatch(/^\/sales\/invoices\/0194/);
    });
    await user.type(screen.getByLabelText('Reçu'), '42000');
    await screen.findByText('Rendu');
    await user.keyboard('{F9}');
    expect(await screen.findByText(/Facture validée, reçu RC-/)).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: /Référence, désignation/ })).toBeNull();
  });

  it('adds and withdraws the free carton with the quantity', async () => {
    const { user } = await blankInvoice();
    await addProduct(user, 'GAU-0090');
    await cell('Quantité, GAU-0090');
    await user.keyboard('20{Enter}');
    expect(await screen.findByText('Gratuit')).toBeTruthy();
    await user.keyboard('{Shift>}{Enter}{/Shift}5{Enter}');
    await waitFor(() => {
      expect(screen.queryByText('Gratuit')).toBeNull();
    });
  });

  it('never validates a total that nobody has seen', async () => {
    const { user } = await blankInvoice();
    await addProduct(user, 'COU-1000');
    await cell('Quantité, COU-1000');
    await screen.findByText('Total TTC');
    await waitFor(() => {
      expect(screen.getAllByText('1 250,00').length).toBeGreaterThan(1);
    });
    await user.keyboard('7{F9}');
    expect(await screen.findByText(/Nouveau total/)).toBeTruthy();
    expect(screen.queryByText(/Facture validée/)).toBeNull();
  });

  it('turns an unknown name into a free line and refuses a wrong price', async () => {
    const { user } = await blankInvoice();
    await user.keyboard('Transport Alger');
    await screen.findByText(/Entrée pour en faire une ligne libre/);
    await user.keyboard('{Enter}');
    const price = await cell('Prix unitaire HT, Transport Alger');
    await user.keyboard('abc{Enter}');
    expect(price.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(price);
  });
});

describe('scanning', () => {
  it('counts a second scan on the same line', async () => {
    await blankInvoice();
    const scanner = userEvent.setup({ delay: null });
    // Keys 10 ms apart, as a scanner sends them, however busy the machine running the test is.
    let time = performance.now();
    const clock = vi.spyOn(Event.prototype, 'timeStamp', 'get');
    clock.mockImplementation(() => (time += 10));
    onTestFinished(() => clock.mockRestore());
    const { PRODUCTS } = await import('../mock/world.js');
    const code = PRODUCTS[0]?.packagings[1]?.barcodes[0]?.code ?? '';
    await scanner.keyboard(`${code}{Enter}`);
    const quantity = await cell('Quantité, CAF-0250');
    expect(quantity.value).toBe('1');
    await scanner.keyboard(`${code}{Enter}`);
    await waitFor(() => {
      expect(quantity.value).toBe('2');
    });
    expect(products().getAttribute('value')).toBe('');
  });
});

describe('credit', () => {
  it('asks a supervisor when the ceiling would be passed', async () => {
    const user = seller();
    open('/sales/invoices/new');
    await screen.findByRole('combobox', { name: /Nom, code/ });
    await user.keyboard('bab ezz');
    await screen.findByRole('option', { name: /Bab Ezzouar/ });
    await user.keyboard('{Enter}');
    await addProduct(user, 'CAF-0250');
    await cell('Quantité, CAF-0250');
    await user.keyboard('40{Enter}');
    await screen.findByText('Dépassement');
    await user.keyboard('{F9}');
    await screen.findByRole('heading', { name: 'Accord d’un responsable' });
    await user.type(screen.getByLabelText('Identifiant du responsable'), 'nadia');
    await user.type(screen.getByLabelText('Code PIN'), '482913{Enter}');
    expect(await screen.findByText(/^FA-\d{4}-\d+$/)).toBeTruthy();
  });
});

describe('without the modules', () => {
  it('has no lot, no depot and no free goods, and leaves no gap', async () => {
    const { user } = await blankInvoice((state) => (state.rights = essentiel));
    await addProduct(user, 'GAU-0090');
    await user.keyboard('20{Enter}');
    const table = await grid();
    const heads = within(table)
      .getAllByRole('columnheader')
      .map((item) => item.textContent);
    expect(heads).not.toContain('Lot, péremption');
    expect(heads).not.toContain('Dépôt');
    expect(screen.queryByText('Gratuit')).toBeNull();
    expect(document.querySelectorAll('[disabled], [aria-disabled=true]')).toHaveLength(0);
  });
});

describe('a validated invoice', () => {
  it('leads to an avoir that keeps its prices and takes no other goods', async () => {
    const user = seller();
    open('/sales/invoices');
    await user.click(await screen.findByRole('link', { name: /000416/ }));
    await screen.findByText('Reste à régler');
    await user.keyboard('{F7}');
    await screen.findByRole('heading', { name: 'Avoir' });
    await user.click(screen.getByRole('button', { name: 'Préparer l’avoir' }));
    await waitFor(() => {
      expect(window.location.pathname).toMatch(/credit-notes/);
    });
    await screen.findByText(/ne se modifie pas/);
    expect(await screen.findByText('TOP-0500')).toBeTruthy();
    expect(screen.queryByLabelText('Quantité, TOP-0500')).toBeNull();
    expect(screen.queryByRole('combobox', { name: /Référence, désignation/ })).toBeNull();
    await user.keyboard('{F9}');
    expect(await screen.findByText(/^AV-\d{4}-\d+$/)).toBeTruthy();
  });
});

describe('returnable packaging', () => {
  /** An invoice of ten packs of juice, each in a crate at 150 DA. */
  async function juice() {
    const { user } = await blankInvoice();
    await addProduct(user, 'JUS-1000');
    await cell('Quantité, JUS-1000');
    await user.keyboard('10{Enter}');
    return user;
  }
  const net = (value: string) => screen.findAllByText(value);

  it('follows the cartons until it is counted, then stays as counted', async () => {
    const user = await juice();
    expect((await screen.findAllByText('1 500,00')).length).toBeGreaterThan(0);
    expect(screen.getByText(/Calculés/)).toBeTruthy();

    await user.keyboard('{F7}');
    const count = await screen.findByLabelText<HTMLInputElement>('Nombre, Casier plastique');
    await waitFor(() => {
      expect(document.activeElement).toBe(count);
    });
    await user.clear(count);
    await user.type(count, '2,5{Enter}');
    expect(await screen.findByText('Un nombre entier.')).toBeTruthy();
    await user.clear(count);
    await user.type(count, '8{Enter}');
    expect((await net('1 200,00')).length).toBeGreaterThan(0);
    expect(await screen.findByText('Comptés à la main.')).toBeTruthy();

    // Another carton, or the draft opened again another day: the count holds.
    const quantity = await cell('Quantité, JUS-1000');
    await user.clear(quantity);
    await user.type(quantity, '12{Enter}');
    await waitFor(() => {
      expect(screen.queryByText(/Enregistrement/)).toBeNull();
    });
    expect((await net('1 200,00')).length).toBeGreaterThan(0);

    await user.keyboard('{F7}');
    await user.click(await screen.findByRole('button', { name: /Recalculer/ }));
    expect((await net('1 800,00')).length).toBeGreaterThan(0);
  });

  it('is paid with the goods, and comes back on the avoir as counted', async () => {
    const user = await juice();
    await screen.findAllByText('1 500,00');
    await user.type(screen.getByLabelText('Reçu'), '900000');
    await user.keyboard('{F9}');
    await screen.findByText(/Facture validée/);
    expect(screen.getAllByText('Réglée').length).toBeGreaterThan(0);
    await user.keyboard('{F7}');
    await user.click(await screen.findByLabelText(/Compter les emballages/));
    const count = await screen.findByLabelText('Nombre, Casier plastique');
    await user.clear(count);
    await user.type(count, '11');
    await user.click(screen.getByRole('button', { name: 'Préparer l’avoir' }));
    expect(await screen.findByText('10 au plus.')).toBeTruthy();
    await user.clear(count);
    await user.type(count, '6');
    await user.click(screen.getByRole('button', { name: 'Préparer l’avoir' }));
    expect(await screen.findByRole('heading', { name: 'Avoir' })).toBeTruthy();
    expect((await screen.findAllByText('900,00')).length).toBeGreaterThan(0);
  });

  it('does not exist in a company without it', async () => {
    const { user } = await blankInvoice((state) => {
      state.rights = essentiel;
    });
    await addProduct(user, 'JUS-1000');
    await screen.findByText('Total TTC');
    expect(screen.queryByText(/emballage|consign/i)).toBeNull();
    await user.keyboard('{F7}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('DraftStore', () => {
  const client = { id: '01940000-0000-7000-8000-000000000009', name: 'X', nameAr: null };
  const line = (quantity: string) => ({
    key: newKey(),
    productId: null,
    sku: null,
    name: 'Transport',
    nameAr: null,
    description: 'Transport',
    packagingLabel: null,
    packagingLabelAr: null,
    unitFactor: '1',
    quantity,
    unitPriceHt: '1',
    isFreeGoods: false,
  });
  /** Answers one call at a time, when told to. */
  function slowServer() {
    const waiting: (() => void)[] = [];
    const sent: { quantity: string; version?: number }[] = [];
    let version = 0;
    const call = vi.fn(async (_endpoint: unknown, input: unknown) => {
      const { body } = input as { body: { version?: number; lines: { quantity: string }[] } };
      sent.push({
        quantity: body.lines[0]?.quantity ?? '',
        ...(body.version ? { version: body.version } : {}),
      });
      await new Promise<void>((resolve) => waiting.push(resolve));
      version += 1;
      return {
        id: client.id,
        version,
        lines: [{ lineHt: body.lines[0]?.quantity }],
        globalDiscountRate: '0',
        totals: { globalDiscount: '0' },
      };
    }) as unknown as ApiClient;
    return { call, sent, answer: () => waiting.shift()?.() };
  }

  it('sends what was typed during a save, with the new version, before it says it is done', async () => {
    const server = slowServer();
    const store = new DraftStore(server.call, 'FACTURE', () => undefined);
    const typed = line('1');
    store.setClient(client);
    store.insert(typed);
    const done = store.flush();
    store.update(typed.key, { quantity: '12' });
    server.answer();
    await vi.waitFor(() => {
      expect(server.sent).toHaveLength(2);
    });
    expect(store.snapshot().pending).toBe(true);
    server.answer();
    await done;
    expect(server.sent).toEqual([{ quantity: '1' }, { quantity: '12', version: 1 }]);
    expect(store.snapshot().pending).toBe(false);
    expect(store.snapshot().figures.get(typed.key)?.lineHt).toBe('12');
    store.close();
  });

  it('keeps the text when the server cannot be reached', async () => {
    const store = new DraftStore(
      createClient({ fetch: () => Promise.reject(new TypeError('offline')) }),
      'DEVIS',
      () => undefined,
    );
    store.setClient(client);
    store.insert(line('3'));
    await expect(store.flush()).rejects.toThrow('offline');
    expect(store.snapshot().lines[0]?.quantity).toBe('3');
    expect(store.snapshot().error).toBeTruthy();
    store.close();
    expect(api.salesDocuments.create.idempotent).toBe(true);
  });

  it('saves the other lines while one still waits for its price', async () => {
    const sent: string[][] = [];
    const refusesWithoutPrice = vi.fn(async (_endpoint: unknown, input: unknown) => {
      const { lines } = (input as { body: { lines: { quantity: string; unitPriceHt?: string }[] } })
        .body;
      sent.push(lines.map(({ quantity }) => quantity));
      const at = lines.findIndex(({ unitPriceHt }) => unitPriceHt === undefined);
      if (at >= 0) {
        throw new ApiError({
          type: 'urn:zaki:problem:request.invalid',
          status: 400,
          code: 'request.invalid',
          requestId: client.id,
          fields: [{ path: `lines.${at}.unitPriceHt`, code: 'no_price' }],
        });
      }
      return {
        id: client.id,
        version: 1,
        lines: lines.map(({ quantity }) => ({ lineHt: quantity })),
        globalDiscountRate: '0',
        totals: { globalDiscount: '0' },
      };
    }) as unknown as ApiClient;
    const store = new DraftStore(refusesWithoutPrice, 'FACTURE', () => undefined);
    const waiting = { ...line('2'), productId: client.id, unitPriceHt: undefined };
    const ready = line('3');
    store.setClient(client);
    store.insert(waiting);
    store.insert(ready);
    await store.flush();
    expect(sent).toEqual([['2', '3'], ['3']]);
    expect(store.snapshot().error).toBeNull();
    expect(store.snapshot().lines.map(lacksPrice)).toEqual([true, false]);
    // The figures stay beside the line they were worked out for.
    expect(store.snapshot().figures.get(ready.key)?.lineHt).toBe('3');
    expect(store.snapshot().figures.has(waiting.key)).toBe(false);

    store.update(waiting.key, { unitPriceHt: '10' });
    await store.flush();
    expect(sent.at(-1)).toEqual(['2', '3']);
    expect(store.snapshot().figures.get(waiting.key)?.lineHt).toBe('2');
    store.close();
  });
});

it('names a monthly invoice and its month', async () => {
  const index = DOCUMENTS.findIndex(({ type, status }) => type === 'BL' && status === 'VALIDATED');
  const delivery = DOCUMENTS[index]!;
  // The dialog opens on the month that has just ended, whatever the day of this test.
  DOCUMENTS[index] = {
    ...delivery,
    issueDate: `${monthBefore(algiersDate(new Date()), 1)}-15`,
    fulfilmentStatus: 'OPEN',
  };
  onTestFinished(() => {
    DOCUMENTS[index] = delivery;
  });
  const user = seller();
  open('/sales/deliveries');
  await user.click(await screen.findByRole('button', { name: /Facture récapitulative/ }));
  await user.click((await screen.findAllByRole('button', { name: 'Préparer la facture' }))[0]!);
  expect(await screen.findByRole('heading', { name: 'Facture récapitulative' })).toBeTruthy();
  expect(screen.getByText(/^Livraisons de \S+ \d{4}$/)).toBeTruthy();
});

it('says which delivery each line of a monthly invoice comes from when crediting a part', async () => {
  const invoice = DOCUMENTS.find(
    (doc) =>
      doc.type === 'FACTURE' &&
      doc.status === 'VALIDATED' &&
      doc.settlementStatus === 'UNPAID' &&
      doc.cancellationStatus !== 'CANCELLED',
  )!;
  const lines = invoice.lines;
  invoice.lines = [1, 2].map((serial) => ({
    ...lines[0]!,
    id: crypto.randomUUID(),
    source: { type: 'BL' as const, number: `BL-00000${serial}`, issueDate: '2026-11-05' },
  }));
  onTestFinished(() => {
    invoice.lines = lines;
  });
  const user = seller();
  open('/sales/invoices');
  await user.click(await screen.findByRole('link', { name: new RegExp(invoice.number!) }));
  await screen.findByText('Reste à régler');
  await user.keyboard('{F7}');
  await user.click(await screen.findByLabelText(/Une partie seulement/));
  expect(screen.getByRole('columnheader', { name: 'BL-000001 du 05/11/2026' })).toBeTruthy();
  expect(
    screen.getByLabelText(/^Quantité à créditer, .*, BL-000002 du 05\/11\/2026$/),
  ).toBeTruthy();
});

it('asks for nothing when the delivery was already paid', async () => {
  const receipt = 'RC-V03-';
  const delivery = DOCUMENTS.filter(
    ({ type, status, fulfilmentStatus }) =>
      type === 'BL' && status === 'VALIDATED' && fulfilmentStatus === 'OPEN',
  ).find((doc) => doc.lines.some(({ sku }) => sku === 'HUI-5000'))!;
  const user = seller();
  open(`/sales/deliveries/${delivery.id}`);
  await user.click(await screen.findByRole('button', { name: /Facturer/ }));
  expect(await screen.findByText('Rien à encaisser : la livraison a déjà été payée.')).toBeTruthy();
  expect(screen.getByText(new RegExp(`^Reçu ${receipt}.* déjà acquitté$`))).toBeTruthy();
  expect(screen.queryByRole('radiogroup', { name: 'Règlement' })).toBeNull();
  expect(screen.queryByLabelText('Reçu')).toBeNull();
  await user.keyboard('{F9}');
  expect(await screen.findByText('Reste à régler')).toBeTruthy();
  const invoice = DOCUMENTS.findLast(({ type }) => type === 'FACTURE')!;
  expect(invoice).toMatchObject({ settlementStatus: 'PAID', totals: { stampDuty: '0' } });
});
