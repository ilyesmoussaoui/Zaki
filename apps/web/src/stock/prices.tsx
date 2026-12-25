import {
  Button,
  Chip,
  DateField,
  DateText,
  Dialog,
  EmptyState,
  EntryGrid,
  ErrorNotice,
  Figure,
  LoadingLine,
  Amount,
  Quantity,
  Rate,
  SearchField,
  Segmented,
  SelectField,
  Switch,
  TextField,
  useCellFocus,
  useFormCheck,
  useServerFieldErrors,
  useShortcuts,
  useToast,
  type Column,
  type EntryColumn,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { algiersDate, formatDate } from '@zaki/i18n';
import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { useAction, useApi, useApiPages } from '../api.js';
import { compare, isNegative, isPositive } from '../decimal.js';
import { ClientPicker, GoodsEntry, useGoodsScan } from '../pickers/index.js';
import { useSession } from '../session.js';
import { useAllPages } from '../shared/all-pages.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { useNextUnit } from '../shared/units.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { figureCell, lineOf, packFields, useGoodsColumns, type GoodsLine } from './goods.js';
import { useT } from './messages.js';
import { codeFrom } from './name-dialog.js';
import { PromotionDialog, PromotionTable } from './promotions.js';

const PRICES = '/stock/price-lists';

export function Prices() {
  const [, params] = useRoute(`${PRICES}/:id`);
  return params ? <PriceListScreen key={params.id} id={params.id} /> : <PriceHome />;
}

type View = 'TIER' | 'CLIENT' | 'promotions';

function PriceHome() {
  const t = useT();
  const { can } = useSession();
  const [view, setView] = useState<View>('TIER');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Api.Promotion | null>(null);
  const mayCreate = can(api.priceLists.create);
  const close = () => {
    setCreating(false);
    setEditing(null);
  };
  return (
    <LedgerPage
      title={t('page.stock.price-lists')}
      hint={t(`prices.hint.${view}`)}
      filters={
        <Segmented<View>
          label={t('prices.view')}
          value={view}
          options={(['TIER', 'CLIENT', 'promotions'] as const).map((value) => ({
            value,
            label: t(`prices.${value}`),
          }))}
          onChange={setView}
        />
      }
    >
      {view === 'promotions' ? (
        <PromotionTable onOpen={mayCreate ? setEditing : undefined} />
      ) : (
        <PriceLists kind={view} />
      )}
      {mayCreate && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            setCreating(true);
          }}
        >
          {t(view === 'promotions' ? 'promo.new' : 'prices.new')}
        </PrimaryAction>
      )}
      {creating && view !== 'promotions' && <NewListDialog kind={view} onClose={close} />}
      {(editing ?? (creating && view === 'promotions')) && (
        <PromotionDialog promotion={editing} onClose={close} />
      )}
    </LedgerPage>
  );
}

function useTierNames() {
  const name = useNames();
  const tiers = useApi(api.priceTiers.list, {});
  return new Map(tiers.data?.items.map((tier) => [tier.id, name(tier.nameFr, tier.nameAr)]));
}

/** A list is in force today, will be, or was. */
export function InForce({
  from,
  to,
  active,
}: {
  from: string;
  to: string | null;
  active: boolean;
}) {
  const t = useT();
  const today = algiersDate(new Date());
  if (!active) return <Chip>{t('inForce.off')}</Chip>;
  if (from > today) return <Chip tone="sel">{t('inForce.later')}</Chip>;
  if (to !== null && to < today) return <Chip>{t('inForce.over')}</Chip>;
  return <Chip tone="ok">{t('inForce.now')}</Chip>;
}

function PriceLists({ kind }: { kind: 'TIER' | 'CLIENT' }) {
  const t = useT();
  const tierOf = useTierNames();
  const list = useApiPages(api.priceLists.list, { query: { kind } });
  const columns: Column<Api.PriceListSummary>[] = [
    { key: 'name', header: t('field.name'), share: 3, cell: (row) => <bdi>{row.name}</bdi> },
    {
      key: 'code',
      header: t('field.code'),
      share: 1.3,
      cell: (row) => <Figure className="text-ink2">{row.code}</Figure>,
    },
    ...(kind === 'TIER'
      ? [
          {
            key: 'tier',
            header: t('prices.tier'),
            share: 1.3,
            cell: (row: Api.PriceListSummary) => row.tierId && tierOf.get(row.tierId),
          },
        ]
      : []),
    {
      key: 'dates',
      header: t('prices.dates'),
      share: 2,
      cell: (row) => (
        <>
          <DateText value={row.validFrom} />
          {row.validTo && (
            <>
              {' – '}
              <DateText value={row.validTo} />
            </>
          )}
        </>
      ),
    },
    {
      key: 'state',
      header: t('list.state'),
      share: 1.2,
      cell: (row) => <InForce from={row.validFrom} to={row.validTo} active={row.isActive} />,
    },
    {
      key: 'count',
      header: t('prices.count'),
      figure: true,
      share: 0.8,
      cell: (row) => <Figure>{row.itemCount}</Figure>,
    },
  ];
  return (
    <PagedTable
      pages={list}
      minWidth={820}
      label={t(`prices.${kind}`)}
      columns={columns}
      rowKey={(row) => row.id}
      rowHref={(row) => `${PRICES}/${row.id}`}
      empty={<EmptyState title={t('prices.none')}>{t('prices.noneHint')}</EmptyState>}
    />
  );
}

function NewListDialog({ kind, onClose }: { kind: 'TIER' | 'CLIENT'; onClose: () => void }) {
  const t = useT();
  const people = useNames();
  const tierOf = useTierNames();
  const [, navigate] = useLocation();
  const [name, setName] = useState('');
  const [tierId, setTierId] = useState('');
  const [client, setClient] = useState<Api.ClientSummary | null>(null);
  const [validFrom, setValidFrom] = useState(algiersDate(new Date()));
  const [validTo, setValidTo] = useState('');
  const form = useFormCheck(api.priceLists.create.body, {
    code: codeFrom(name),
    name,
    validFrom,
    validTo: validTo || null,
    target: kind === 'TIER' ? { kind, tierId } : { kind, clientId: client?.id ?? '' },
  });
  const create = useAction(api.priceLists.create, {
    refresh: [api.priceLists.list],
    onDone: (created) => {
      navigate(`${PRICES}/${created.id}`);
    },
  });
  const errors = { ...useServerFieldErrors(create.error), ...form.errors };
  return (
    <Dialog
      wide
      title={t('prices.new')}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) create.mutate({ body });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={create.isPending}>
            {t('prices.create')}
          </Button>
        </>
      }
    >
      {create.error && <ErrorNotice error={create.error} />}
      {kind === 'CLIENT' &&
        (client ? (
          <p className="flex items-center gap-3">
            <b className="text-name font-semibold">
              <bdi>{people(client.legalName, client.legalNameAr)}</bdi>
            </b>
            <Button
              variant="quiet"
              onClick={() => {
                setClient(null);
              }}
            >
              {t('action.edit')}
            </Button>
          </p>
        ) : (
          <div>
            <ClientPicker
              onChoose={(chosen) => {
                setClient(chosen);
                setName(`${t('prices.negotiated')} ${chosen.legalName}`);
              }}
            />
            {errors['target.clientId'] && (
              <p role="alert" className="mt-1 text-label text-stamp">
                {errors['target.clientId']}
              </p>
            )}
          </div>
        ))}
      <TextField
        label={t('field.name')}
        value={name}
        error={errors.name ?? errors.code}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        {kind === 'TIER' && (
          <SelectField
            label={t('prices.tier')}
            placeholder={t('product.choose')}
            value={tierId}
            error={errors['target.tierId']}
            options={[...tierOf].map(([value, label]) => ({ value, label }))}
            onChange={setTierId}
          />
        )}
        <DateField
          label={t('prices.from')}
          value={validFrom}
          error={errors.validFrom}
          onChange={setValidFrom}
        />
        <DateField
          label={t('prices.to')}
          optional
          value={validTo}
          error={errors.validTo}
          onChange={setValidTo}
        />
      </div>
    </Dialog>
  );
}

interface PriceRow extends GoodsLine {
  readonly minQuantity: string;
  readonly unitPriceHt: string;
  readonly discountRate: string;
}
const MOST_SHOWN = 200;

function PriceListScreen({ id }: { id: string }) {
  const list = useApi(api.priceLists.get, { params: { id } });
  const items = useAllPages(api.priceLists.items, { params: { id }, query: {} });
  const failed = list.error ?? items.error;
  if (list.data && items.data && !items.isRefetching)
    return <PriceEditor key={list.data.version} list={list.data} items={items.data} />;
  return (
    <div className="flex-1 bg-sheet">
      <LoadingLine active={!failed} />
      {failed && <ErrorNotice className="m-5" error={failed} />}
    </div>
  );
}

const rowOf = (item: Api.PriceListItem): PriceRow => ({
  key: item.id,
  productId: item.productId,
  sku: item.sku,
  nameFr: item.nameFr,
  nameAr: item.nameAr,
  packagingId: item.packagingId,
  packFr: item.packagingNameFr,
  packAr: item.packagingNameAr,
  packQuantity: '1',
  quantity: item.minQuantity,
  minQuantity: item.minQuantity,
  unitPriceHt: item.unitPriceHt,
  discountRate: item.discountRate,
});
const wireRow = ({ packagingId, minQuantity, unitPriceHt, discountRate }: PriceRow) => ({
  packagingId,
  minQuantity,
  unitPriceHt,
  discountRate,
});

/** Every price of the list on one sheet, changed in place and saved together. */
function PriceEditor({
  list,
  items,
}: {
  list: Api.PriceListSummary;
  items: readonly Api.PriceListItem[];
}) {
  const t = useT();
  const toast = useToast();
  const { can } = useSession();
  const tierOf = useTierNames();
  const [, navigate] = useLocation();
  const [initial] = useState(() => items.map(rowOf));
  const [rows, setRows] = useState<readonly PriceRow[]>(initial);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [typed, setTyped] = useState('');
  const [leaving, setLeaving] = useState(false);
  const q = useDeferredValue(typed.trim().toLowerCase());
  const entry = useRef<HTMLInputElement>(null);
  const { container, focusCell } = useCellFocus();
  const nextUnit = useNextUnit();
  const mayEdit = can(api.priceLists.saveItems);
  const save = useAction(api.priceLists.saveItems, {
    refresh: [api.priceLists.list, api.priceLists.items, api.priceLists.get, api.products.search],
    onDone: () => {
      toast(t('prices.saved'));
    },
  });
  const setActive = useAction(api.priceLists.update, {
    refresh: [api.priceLists.list, api.priceLists.get, api.products.search],
  });

  const edit = (row: PriceRow, change: Partial<PriceRow>) => {
    setRows((current) =>
      current.map((item) => (item.key === row.key ? { ...item, ...change } : item)),
    );
    setTouched((current) => new Set(current).add(row.productId));
  };
  const add = (hit: Api.ProductHit, packagingId?: string) => {
    const line = lineOf(hit, packagingId);
    if (!line) return undefined;
    const twin = rows.find(
      (row) => row.productId === line.productId && row.packagingId === line.packagingId,
    );
    const row: PriceRow = {
      ...line,
      // The second row of a product is a volume discount: it starts higher than the first.
      minQuantity: twin ? '10' : '1',
      unitPriceHt: twin?.unitPriceHt ?? hit.price?.unitPriceHt ?? '0',
      discountRate: '0',
    };
    setRows((current) => [...current, row]);
    setTouched((current) => new Set(current).add(row.productId));
    setTyped('');
    focusCell(row.key, twin ? 'min' : 'price');
    return undefined;
  };
  useGoodsScan(add, { enabled: mayEdit });

  const leave = () => {
    if (touched.size > 0 && !leaving) setLeaving(true);
    else navigate(PRICES);
  };
  useShortcuts([{ combo: 'Escape', label: t('action.close'), run: leave }]);

  const shown = useMemo(
    () =>
      q === ''
        ? rows
        : rows.filter((row) =>
            `${row.sku} ${row.nameFr} ${row.nameAr ?? ''}`.toLowerCase().includes(q),
          ),
    [rows, q],
  );
  const goods = useGoodsColumns<PriceRow>(
    mayEdit
      ? (row) => {
          void nextUnit(row.productId, row.packagingId).then((pack) => {
            // The price was for the other pack: it has to be typed again.
            if (pack) edit(row, { ...packFields(pack), unitPriceHt: '0' });
          });
        }
      : undefined,
  );
  const columns: EntryColumn<PriceRow>[] = [
    ...goods,
    {
      key: 'min',
      header: t('prices.min'),
      share: 1,
      figure: true,
      cell: (row) => <Quantity value={row.minQuantity} />,
      ...(mayEdit
        ? {
            edit: figureCell<PriceRow>({
              label: (row) => t('prices.minOf', { product: row.sku }),
              value: (row) => row.minQuantity,
              accept: isPositive,
              onChange: (row, minQuantity) => {
                edit(row, { minQuantity });
              },
            }),
          }
        : {}),
    },
    {
      key: 'price',
      header: t('column.price'),
      share: 1.4,
      figure: true,
      cell: (row) => <Amount value={row.unitPriceHt} className="font-semibold" />,
      ...(mayEdit
        ? {
            edit: figureCell<PriceRow>({
              label: (row) => t('prices.priceOf', { product: row.sku }),
              value: (row) => row.unitPriceHt,
              accept: isPositive,
              onChange: (row, unitPriceHt) => {
                edit(row, { unitPriceHt });
              },
            }),
          }
        : {}),
    },
    {
      key: 'discount',
      header: t('prices.discount'),
      share: 1,
      figure: true,
      cell: (row) => isPositive(row.discountRate) && <Rate value={row.discountRate} />,
      ...(mayEdit
        ? {
            edit: figureCell<PriceRow>({
              label: (row) => t('prices.discountOf', { product: row.sku }),
              value: (row) => row.discountRate,
              accept: (figure) => !isNegative(figure) && compare(figure, '100') <= 0,
              onChange: (row, discountRate) => {
                edit(row, { discountRate });
              },
            }),
          }
        : {}),
    },
  ];
  const missing = rows.find((row) => touched.has(row.productId) && !isPositive(row.unitPriceHt));
  return (
    <div className="flex flex-1 flex-col bg-sheet">
      <div className="flex flex-wrap items-end justify-between gap-4 px-5 pt-5 pb-4">
        <div className="min-w-0">
          <h1 className="text-title">
            <bdi>{list.name}</bdi>
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-ink2">
            <InForce from={list.validFrom} to={list.validTo} active={list.isActive} />
            {list.tierId && tierOf.get(list.tierId)}
            <span>
              {list.validTo
                ? t('prices.between', {
                    from: formatDate(list.validFrom),
                    to: formatDate(list.validTo),
                  })
                : t('prices.since', { from: formatDate(list.validFrom) })}
            </span>
          </p>
        </div>
        {can(api.priceLists.update) && (
          <span className="flex items-center gap-1">
            <Switch
              checked={list.isActive}
              label={t('prices.active')}
              onChange={(isActive) => {
                if (touched.size === 0)
                  setActive.mutate({
                    params: { id: list.id },
                    body: { isActive, version: list.version },
                  });
              }}
            />
            {t('prices.active')}
          </span>
        )}
      </div>
      <div className="flex px-5 pb-3">
        {/* F2 belongs to the entry line here. */}
        <SearchField quiet label={t('products.search')} value={typed} onChange={setTyped} />
      </div>
      {save.error && <ErrorNotice error={save.error} />}
      <EntryGrid
        label={list.name}
        columns={columns}
        rows={shown.slice(0, MOST_SHOWN)}
        rowKey={(row) => row.key}
        rowTone={(row) => (touched.has(row.productId) ? 'ok' : undefined)}
        container={container}
        onEnd={() => entry.current?.focus()}
        {...(mayEdit
          ? {
              onRemove: (row: PriceRow) => {
                setRows((current) => current.filter((item) => item.key !== row.key));
                setTouched((current) => new Set(current).add(row.productId));
              },
            }
          : {})}
        entry={
          mayEdit && (
            <GoodsEntry
              count={rows.length}
              clientId={list.clientId ?? undefined}
              inputRef={entry}
              onChoose={add}
            />
          )
        }
      />
      {shown.length > MOST_SHOWN && (
        <p className="px-5 py-3 text-ink2">{t('prices.more', { count: MOST_SHOWN })}</p>
      )}
      {mayEdit && touched.size > 0 && (
        <PrimaryAction
          busy={save.isPending}
          onRun={() => {
            if (missing) {
              focusCell(missing.key, 'price');
              toast(t('prices.missing', { product: missing.sku }), 'bad');
              return;
            }
            save.mutate({
              params: { id: list.id },
              body: {
                version: list.version,
                products: [...touched].map((productId) => ({
                  productId,
                  rows: rows.filter((row) => row.productId === productId).map(wireRow),
                })),
              },
            });
          }}
        >
          {t('action.save')}
        </PrimaryAction>
      )}
      {leaving && (
        <ConfirmDialog
          danger
          title={t('leave.title')}
          confirm={t('leave.confirm')}
          onConfirm={leave}
          onClose={() => {
            setLeaving(false);
          }}
        >
          <p>{t('leave.text')}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
