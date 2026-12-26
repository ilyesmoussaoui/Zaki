import {
  Amount,
  Chip,
  Figure,
  Highlight,
  Kbd,
  Lookup,
  problemOf,
  Quantity,
  useScanner,
  ShortcutScope,
  useShortcuts,
  useToast,
  type LookupColumn,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { formatQuantity } from '@zaki/i18n';
import { useQueryClient } from '@tanstack/react-query';
import { keyOf } from '@zaki/ui/data';
import { useDeferredValue, useRef, useState, type Ref, type RefObject } from 'react';
import { call, useApi } from '../api.js';
import { multiply, quotient, round, sum } from '../decimal.js';
import { useNames } from '../shared/names.js';
import { useT } from './messages.js';

/** F4 comes back to the partner field from anywhere on the screen, as the key beside it says. */
function PartnerKey({
  label,
  input,
}: {
  label: string;
  input: RefObject<HTMLInputElement | null>;
}) {
  useShortcuts([{ combo: 'F4', label, run: () => input.current?.focus() }]);
  return null;
}

export function ClientPicker({
  autoFocus = true,
  onChoose,
  onLeave,
  onCreate,
}: {
  autoFocus?: boolean;
  onChoose: (client: Api.ClientSummary) => void;
  onLeave?: () => void;
  onCreate?: (name: string) => void;
}) {
  const t = useT();
  const name = useNames();
  const input = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState('');
  const q = useDeferredValue(typed.trim());
  const found = useApi(
    api.clients.list,
    { query: { q, limit: 12 } },
    { enabled: q !== '', keepPrevious: true },
  );
  const columns: LookupColumn<Api.ClientSummary>[] = [
    {
      key: 'name',
      header: t('client.name'),
      width: 'minmax(0,1fr)',
      cell: (row, query) => <Highlight text={name(row.legalName, row.legalNameAr)} query={query} />,
    },
    {
      key: 'place',
      header: t('client.place'),
      width: '130px',
      cell: (row) => row.commune && name(row.commune.nameFr, row.commune.nameAr),
    },
    {
      key: 'code',
      header: t('client.code'),
      width: '80px',
      cell: (row) => <Figure>{row.code}</Figure>,
    },
    {
      key: 'available',
      header: t('client.available'),
      width: '130px',
      figure: true,
      cell: (row) =>
        row.isBlocked ? (
          <Chip tone="bad">{t('client.blocked')}</Chip>
        ) : row.exposure.available === null ? (
          t('state.unlimited')
        ) : (
          <Amount value={row.exposure.available} />
        ),
    },
  ];
  return (
    <div className="min-w-0">
      <ShortcutScope>
        <PartnerKey label={t('client.key')} input={input} />
      </ShortcutScope>
      <p className="flex items-center gap-2 text-[13px] text-ink2">
        <Kbd combo="F4" />
        {t('client.key')}
      </p>
      <div className="mt-0.5 border-b-2 border-carbon">
        <Lookup
          autoFocus={autoFocus}
          inputRef={input}
          label={t('client.search')}
          placeholder={t('client.search')}
          typed={typed}
          onType={setTyped}
          items={q === '' ? undefined : found.data?.items}
          loading={found.isFetching || q !== typed.trim()}
          itemKey={(row) => row.id}
          columns={columns}
          onChoose={onChoose}
          {...(onLeave ? { onLeave } : {})}
          {...(onCreate ? { onNothing: onCreate } : {})}
          empty={t(onCreate ? 'client.noneCreate' : 'client.none')}
        />
      </div>
    </div>
  );
}

/** A supplier, found the way a client is: a few letters and Enter. */
export function SupplierPicker({
  onChoose,
  onLeave,
  onCreate,
}: {
  onChoose: (supplier: Api.Supplier) => void;
  onLeave?: () => void;
  onCreate?: (name: string) => void;
}) {
  const t = useT();
  const name = useNames();
  const input = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState('');
  const q = useDeferredValue(typed.trim());
  const found = useApi(
    api.suppliers.list,
    { query: { q, limit: 12 } },
    { enabled: q !== '', keepPrevious: true },
  );
  return (
    <div className="min-w-0">
      <ShortcutScope>
        <PartnerKey label={t('supplier.key')} input={input} />
      </ShortcutScope>
      <p className="flex items-center gap-2 text-[13px] text-ink2">
        <Kbd combo="F4" />
        {t('supplier.key')}
      </p>
      <div className="mt-0.5 border-b-2 border-carbon">
        <Lookup
          autoFocus
          inputRef={input}
          label={t('supplier.search')}
          placeholder={t('supplier.search')}
          typed={typed}
          onType={setTyped}
          items={q === '' ? undefined : found.data?.items}
          loading={found.isFetching || q !== typed.trim()}
          itemKey={(row) => row.id}
          columns={[
            {
              key: 'name',
              header: t('supplier.name'),
              width: 'minmax(0,1fr)',
              cell: (row, query) => (
                <Highlight text={name(row.legalName, row.legalNameAr)} query={query} />
              ),
            },
            {
              key: 'code',
              header: t('client.code'),
              width: '90px',
              cell: (row) => <Figure>{row.code}</Figure>,
            },
            {
              key: 'balance',
              header: t('supplier.balance'),
              width: '130px',
              figure: true,
              cell: (row) =>
                row.isBlocked ? (
                  <Chip tone="bad">{t('client.blocked')}</Chip>
                ) : (
                  <Amount value={row.balance} />
                ),
            },
          ]}
          onChoose={onChoose}
          {...(onLeave ? { onLeave } : {})}
          {...(onCreate ? { onNothing: onCreate } : {})}
          empty={t(onCreate ? 'supplier.noneCreate' : 'supplier.none')}
        />
      </div>
    </div>
  );
}

/** The pack this product is sold in: the one of its price, or else its usual one. */
const soldIn = ({ packagings, price }: Api.ProductHit): Api.Packaging | undefined =>
  packagings.find(({ id }) => id === price?.packagingId) ??
  packagings.find(({ isSalesDefault }) => isSalesDefault) ??
  packagings[0];

/** Whole packs of the default sales unit, over every depot this person may see. */
const packsLeft = (hit: Api.ProductHit): string => {
  const base = soldIn(hit)?.baseQuantity ?? '1';
  const packs = quotient(sum(hit.stock.map(({ available }) => available)), base);
  return packs.replace(/\..*$/, '');
};

export function ProductPicker({
  clientId,
  inputRef,
  onChoose,
  onFreeText,
  onLeave,
}: {
  clientId: string | undefined;
  inputRef: Ref<HTMLInputElement>;
  onChoose: (hit: Api.ProductHit) => void;
  onFreeText?: (text: string) => void;
  onLeave?: () => void;
}) {
  const t = useT();
  const name = useNames();
  const [typed, setTyped] = useState('');
  const q = useDeferredValue(typed.trim());
  const found = useApi(
    api.products.search,
    { query: { q, ...(clientId ? { clientId } : {}) } },
    { enabled: q !== '', keepPrevious: true },
  );
  const items = q === '' ? undefined : found.data?.items;
  const costs = items?.some(({ pmp }) => pmp !== null) ?? false;
  const columns: LookupColumn<Api.ProductHit>[] = [
    {
      key: 'sku',
      header: t('column.reference'),
      width: '92px',
      cell: (row, query) => (
        <Figure>
          <Highlight text={row.sku} query={query} />
        </Figure>
      ),
    },
    {
      key: 'name',
      header: t('column.name'),
      width: 'minmax(0,1fr)',
      cell: (row, query) => <Highlight text={name(row.nameFr, row.nameAr)} query={query} />,
    },
    {
      key: 'unit',
      header: t('column.unit'),
      width: '90px',
      cell: (row) => {
        const pack = soldIn(row);
        return pack && name(pack.nameFr, pack.nameAr);
      },
    },
    {
      key: 'stock',
      header: t('product.stock'),
      width: '80px',
      figure: true,
      cell: (row) => <Quantity value={packsLeft(row)} />,
    },
    ...(costs
      ? [
          {
            key: 'pmp',
            header: t('product.pmp'),
            width: '90px',
            figure: true,
            // For the same pack as the price beside it.
            cell: (row: Api.ProductHit) =>
              row.pmp && (
                <Amount value={round(multiply(row.pmp, soldIn(row)?.baseQuantity ?? '1'), 2)} />
              ),
          },
        ]
      : []),
    {
      key: 'price',
      header: t('column.price'),
      width: '100px',
      figure: true,
      cell: (row) =>
        row.price && <Amount value={row.price.unitPriceHt} className="font-semibold" />,
    },
  ];
  return (
    <Lookup
      inputRef={inputRef}
      label={t('product.search')}
      placeholder={t('product.search')}
      typed={typed}
      onType={setTyped}
      items={items}
      loading={found.isFetching || q !== typed.trim()}
      itemKey={(row) => row.id}
      columns={columns}
      onChoose={(hit) => {
        setTyped('');
        onChoose(hit);
      }}
      {...(onLeave ? { onLeave } : {})}
      {...(onFreeText
        ? {
            onNothing: (text: string) => {
              setTyped('');
              onFreeText(text);
            },
          }
        : {})}
      empty={t(onFreeText ? 'product.noneFree' : 'product.none')}
    />
  );
}

/** The line under the others: F2, a few letters, Enter. Up goes back to the last line. */
export function GoodsEntry({
  count,
  onUp,
  ...picker
}: Omit<Parameters<typeof ProductPicker>[0], 'inputRef'> & {
  count: number;
  inputRef: RefObject<HTMLInputElement | null>;
  onUp?: () => void;
}) {
  const t = useT();
  useShortcuts([
    { combo: 'F2', label: t('key.product'), run: () => picker.inputRef.current?.focus() },
  ]);
  return (
    <div
      className="flex h-10 items-center gap-3 ps-5 pe-3"
      onKeyDown={(event) => {
        const empty = event.target instanceof HTMLInputElement && event.target.value === '';
        if (event.key !== 'ArrowUp' || !empty || count === 0 || !onUp) return;
        event.preventDefault();
        onUp();
      }}
    >
      <Figure className="w-6 text-ink3">{count + 1}</Figure>
      <Kbd combo="F2" />
      <ProductPicker {...picker} />
    </div>
  );
}

/**
 * A scan anywhere on the page. `onFound` returns the new quantity when it added to a line that
 * was already there, so the person hears about it without looking for the line.
 */
export function useGoodsScan(
  onFound: (product: Api.ProductHit, packagingId: string) => string | undefined,
  { clientId, enabled = true }: { clientId?: string | undefined; enabled?: boolean } = {},
) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const cache = useQueryClient();
  useScanner((code) => {
    if (!enabled) return;
    const input = { params: { code }, query: clientId ? { clientId } : {} };
    cache
      .fetchQuery({
        queryKey: keyOf(api.barcodes.lookup, input),
        queryFn: () => call(api.barcodes.lookup, input),
      })
      .then(
        ({ product, packagingId }) => {
          const quantity = onFound(product, packagingId);
          if (quantity === undefined) return;
          toast(
            t('scan.again', {
              product: name(product.nameFr, product.nameAr),
              quantity: formatQuantity(quantity),
            }),
          );
        },
        (error: unknown) => {
          const unknown = problemOf(error).code === 'resource.not_found';
          toast(unknown ? t('scan.unknown', { code }) : t('scan.failed'), 'bad');
        },
      );
  });
}
