import {
  allows,
  Amount,
  Box,
  Button,
  Chip,
  EntryGrid,
  ErrorNotice,
  Figure,
  Line,
  NetPanel,
  Quantity,
  useCellFocus,
  useShortcuts,
  useToast,
  Workspace,
  type EntryColumn,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import {
  algiersDate,
  formatAmount,
  formatDate,
  parseDateInput,
  parseDecimalInput,
} from '@zaki/i18n';
import { keyOf } from '@zaki/ui/data';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { call, useAction, useApi } from '../api.js';
import { add, compare, isPositive, multiply, quotient, round, sum, typing } from '../decimal.js';
import { GoodsEntry, useGoodsScan } from '../pickers/index.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { useNames } from '../shared/names.js';
import { DateFact, SheetHead, TextFact } from '../shared/sheet.js';
import { useNextUnit } from '../shared/units.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { inDinars, rateOf, useKeepFile, type ImportFile, type ImportInvoice } from './files.js';
import { LeaveDialog } from './header-form.js';
import { useT } from './messages.js';
import { useBackTo } from './page.js';
import { Foreign } from './parts.js';

interface DraftLine {
  key: string;
  productId: string;
  sku: string;
  nameFr: string;
  nameAr: string | null;
  packagingId: string | null;
  packFr: string | null;
  packAr: string | null;
  packQuantity: string;
  quantity: string;
  unitPriceForeign: string;
  hsCode: string | null;
  weightKg: string | null;
  volumeM3: string | null;
  tracksLots: boolean;
  lotNumber: string | null;
  productionDate: string | null;
  expiryDate: string | null;
}
const lineOf = (line: ImportInvoice['lines'][number]): DraftLine => ({
  key: line.id,
  productId: line.productId,
  sku: line.sku,
  nameFr: line.nameFr,
  nameAr: line.nameAr,
  packagingId: line.packagingId,
  packFr: line.packagingNameFr,
  packAr: line.packagingNameAr,
  packQuantity: quotient(line.quantity, line.packagingQuantity),
  quantity: line.packagingQuantity,
  unitPriceForeign: line.unitPriceForeign,
  hsCode: line.hsCode,
  weightKg: line.weightKg,
  volumeM3: line.volumeM3,
  tracksLots: line.tracksLots ?? false,
  lotNumber: line.lotNumber ?? null,
  productionDate: line.productionDate ?? null,
  expiryDate: line.expiryDate ?? null,
});
type Edit = NonNullable<EntryColumn<DraftLine>['edit']>;

let counter = 0;
const newKey = () => `i${++counter}`;
const lotMissing = (line: DraftLine): boolean =>
  line.tracksLots && (!line.lotNumber || !(line.expiryDate ?? line.productionDate));

/** The invoice of the foreign supplier, typed as it is printed: quantities, prices, weights. */
export function InvoiceEditor({ file, invoiceId }: { file: ImportFile; invoiceId: string }) {
  const t = useT();
  const toast = useToast();
  const keep = useKeepFile();
  const back = useBackTo(file);
  const { access } = useSession();
  const cache = useQueryClient();
  const hasLots = allows({ module: 'batch_fefo' }, access);
  const invoice = file.invoices.find(({ id }) => id === invoiceId);
  const [start] = useState(() => (invoice?.lines ?? []).map(lineOf));
  const [lines, setLines] = useState(start);
  const [initial] = useState({
    number: invoice?.number ?? '',
    invoiceDate: invoice?.invoiceDate ?? '',
    dueDate: invoice?.dueDate ?? null,
    rate: typing(invoice?.exchangeRate),
  });
  const [head, setHead] = useState(initial);
  const [tried, setTried] = useState(false);
  const [open, setOpen] = useState<'leave' | 'remove' | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const { container, focusCell } = useCellFocus();
  const entry = useRef<HTMLInputElement>(null);
  const code = file.currencyCode;
  const known = useApi(api.exchangeRates.list, {}, { enabled: code !== 'DZD' });
  const last = known.data?.currencies.find((item) => item.code === code)?.invoiceRate;
  const dirty = lines !== start || head !== initial;
  const rate = code === 'DZD' ? '1' : rateOf(head.rate);

  const update = (key: string, change: Partial<DraftLine>) => {
    setLines((rows) => rows.map((row) => (row.key === key ? { ...row, ...change } : row)));
  };
  const toEntry = () => {
    entry.current?.focus();
  };
  const add1 = (hit: Api.ProductHit, packagingId?: string, scanned = false) => {
    const pack =
      hit.packagings.find(({ id }) => id === packagingId) ??
      hit.packagings.find((item) => item.isPurchaseDefault) ??
      hit.packagings[0];
    if (!pack) return undefined;
    const twin = lines.findLast((row) => row.productId === hit.id && row.packagingId === pack.id);
    if (scanned && twin) {
      const quantity = add(twin.quantity, '1');
      update(twin.key, { quantity });
      return quantity;
    }
    const key = newKey();
    setLines((rows) => [
      ...rows,
      {
        key,
        productId: hit.id,
        sku: hit.sku,
        nameFr: hit.nameFr,
        nameAr: hit.nameAr,
        packagingId: pack.id,
        packFr: pack.nameFr,
        packAr: pack.nameAr,
        packQuantity: pack.baseQuantity,
        quantity: '1',
        unitPriceForeign: twin?.unitPriceForeign ?? '0',
        hsCode: twin?.hsCode ?? null,
        weightKg: null,
        volumeM3: null,
        tracksLots: false,
        lotNumber: null,
        productionDate: null,
        expiryDate: null,
      },
    ]);
    if (hasLots) {
      // The search does not say whether a product follows lots; its own record does.
      const input = { params: { id: hit.id } };
      void cache
        .fetchQuery({
          queryKey: keyOf(api.products.get, input),
          queryFn: () => call(api.products.get, input),
          staleTime: 60_000,
        })
        .then(({ tracksLots }) => {
          if (tracksLots) update(key, { tracksLots });
        })
        .catch(() => null);
    }
    if (!scanned) focusCell(key, 'quantity');
    return undefined;
  };
  useGoodsScan((hit, packagingId) => add1(hit, packagingId, true));
  const unitAfter = useNextUnit();
  const nextUnit = (line: DraftLine) => {
    void unitAfter(line.productId, line.packagingId ?? undefined).then((pack) => {
      if (!pack) return;
      update(line.key, {
        packagingId: pack.id,
        packFr: pack.nameFr,
        packAr: pack.nameAr,
        packQuantity: pack.baseQuantity,
        weightKg: null,
        volumeM3: null,
      });
    });
  };

  const done = (text: 'invoice.saved' | 'invoice.removed') => ({
    onDone: (answer: ImportFile) => {
      keep(answer);
      toast(t(text));
      back();
    },
  });
  const create = useAction(api.importFiles.addInvoice, done('invoice.saved'));
  const change = useAction(api.importFiles.updateInvoice, done('invoice.saved'));
  const remove = useAction(api.importFiles.removeInvoice, done('invoice.removed'));
  const failure = create.error ?? change.error;
  const priced = lines.every((line) => isPositive(line.unitPriceForeign));
  const complete = head.number !== '' && head.invoiceDate !== '' && rate !== null;

  const submit = useRef(() => {});
  const save = () => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setTried(true);
    // Blurring commits the last cell; what it changed is read on the next frame.
    requestAnimationFrame(() => {
      submit.current();
    });
  };
  const leave = () => {
    if (dirty) setOpen('leave');
    else back();
  };
  const lots = hasLots && lines.some((line) => line.tracksLots);
  const columns = useColumns({ code, lots, update, nextUnit });
  useEffect(() => {
    submit.current = () => {
      if (container.current?.querySelector('[aria-invalid="true"]')) return;
      if (lines.length === 0) {
        toast(t('invoice.empty'), 'bad');
        toEntry();
        return;
      }
      if (!complete || !priced) return;
      const body = {
        version: file.version,
        number: head.number,
        invoiceDate: head.invoiceDate,
        dueDate: head.dueDate,
        exchangeRate: rate,
        fileId: invoice?.fileId ?? null,
        lines: lines.map((line) => ({
          productId: line.productId,
          packagingId: line.packagingId,
          quantity: line.quantity,
          unitPriceForeign: line.unitPriceForeign,
          hsCode: line.hsCode,
          weightKg: line.weightKg,
          volumeM3: line.volumeM3,
          ...(lots
            ? {
                lotNumber: line.lotNumber,
                productionDate: line.productionDate,
                expiryDate: line.expiryDate,
              }
            : {}),
        })),
      };
      if (invoice) change.mutate({ params: { id: file.id, partId: invoice.id }, body });
      else create.mutate({ params: { id: file.id }, body });
    };
  });
  useShortcuts([
    {
      combo: 'F6',
      label: t('key.unit'),
      run: () => {
        const line = lines.find(({ key }) => key === current) ?? lines.at(-1);
        if (line) nextUnit(line);
      },
    },
    { combo: 'Escape', label: t('action.close'), run: leave },
  ]);

  const total = sum(lines.map((line) => multiply(line.quantity, line.unitPriceForeign)));
  const measured = (key: 'weightKg' | 'volumeM3') => sum(lines.map((line) => line[key] ?? '0'));
  return (
    <>
      <Workspace
        aside={
          <>
            <Box title={t('invoice.totals')}>
              <Line label={t('goods.title')} strong>
                <Foreign value={round(total, 2)} code={code} />
              </Line>
              {isPositive(measured('weightKg')) && (
                <Line label={t('measure.WEIGHT')}>
                  <Quantity value={measured('weightKg')} /> {t('unit.kg')}
                </Line>
              )}
              {isPositive(measured('volumeM3')) && (
                <Line label={t('measure.VOLUME')}>
                  <Quantity value={measured('volumeM3')} /> {t('unit.m3')}
                </Line>
              )}
            </Box>
            <p className="px-4 text-[13px] text-ink2">{t('invoice.measureHint')}</p>
            <NetPanel label={t('invoice.inDinars')} below={t('dza')}>
              {rate === null ? '–' : formatAmount(inDinars(round(total, 2), rate))}
            </NetPanel>
          </>
        }
      >
        <SheetHead
          title={t('invoice.title')}
          state={
            <>
              <Figure className="font-semibold text-ink">{file.number}</Figure>
              <br />
              {t('invoice.hint')}
            </>
          }
          party={
            <div className="min-w-0">
              <p className="text-[13px] text-ink2">{t('file.supplier')}</p>
              <p className="mt-0.5 text-name leading-tight font-semibold">
                <bdi>{file.supplierName}</bdi>
              </p>
              {last && (
                <p className="mt-1 text-[13px] text-ink2">
                  {t('rate.last')}{' '}
                  <Button
                    variant="quiet"
                    className="h-auto! text-[14px]"
                    onClick={() => {
                      setHead({ ...head, rate: typing(last.rate) });
                    }}
                  >
                    <Figure>{typing(last.rate)}</Figure>
                  </Button>{' '}
                  · <Figure>{formatDate(last.date)}</Figure>
                </p>
              )}
            </div>
          }
          facts={
            <div className="grid w-full max-w-[330px] content-start">
              <TextFact
                label={t('invoice.number')}
                value={head.number}
                onChange={(number) => {
                  setHead({ ...head, number });
                }}
              />
              <DateFact
                label={t('invoice.date')}
                value={head.invoiceDate || null}
                onChange={(invoiceDate) => {
                  setHead({ ...head, invoiceDate });
                }}
              />
              <DateFact
                label={t('invoice.due')}
                value={head.dueDate}
                onChange={(dueDate) => {
                  setHead({ ...head, dueDate });
                }}
              />
              {code !== 'DZD' && (
                <TextFact
                  label={t('rate.of', { currency: code })}
                  value={head.rate}
                  onChange={(typed) => {
                    setHead({ ...head, rate: typed });
                  }}
                />
              )}
              {tried && !complete && (
                <p role="alert" className="mt-1 text-label text-stamp">
                  {t(rate === null && head.rate ? 'rate.wrong' : 'invoice.incomplete')}
                </p>
              )}
            </div>
          }
        />
        {failure && <ErrorNotice error={failure} />}
        {tried && !priced && (
          <p role="alert" className="px-5 pb-2 text-stamp">
            {t('invoice.noPrice')}
          </p>
        )}
        <EntryGrid
          label={t('goods.title')}
          columns={columns}
          rows={lines}
          rowKey={(row) => row.key}
          rowTone={(row) =>
            tried && !isPositive(row.unitPriceForeign)
              ? 'bad'
              : lots && lotMissing(row)
                ? 'warn'
                : undefined
          }
          container={container}
          onCurrent={(row) => {
            setCurrent(row?.key ?? null);
          }}
          onRemove={(row) => {
            setLines(lines.filter(({ key }) => key !== row.key));
          }}
          onEnd={toEntry}
          minWidth={lots ? 1180 : 940}
          entry={
            <GoodsEntry
              count={lines.length}
              clientId={undefined}
              inputRef={entry}
              onChoose={(hit) => {
                add1(hit);
              }}
              onUp={() => {
                const end = lines.at(-1);
                if (end) focusCell(end.key, 'quantity');
              }}
            />
          }
        />
        {lots && lines.some(lotMissing) && (
          <p className="px-5 pt-3 text-warn">{t('lot.missing')}</p>
        )}
        {invoice && (
          <div className="mt-auto px-5 py-2">
            <Button
              variant="quiet"
              className="text-[13px]"
              onClick={() => {
                setOpen('remove');
              }}
            >
              {t('invoice.remove')}
            </Button>
          </div>
        )}
      </Workspace>
      <PrimaryAction busy={create.isPending || change.isPending} onRun={save}>
        {t('invoice.save')}
      </PrimaryAction>
      {open === 'leave' && (
        <LeaveDialog
          onLeave={back}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
      {open === 'remove' && invoice && (
        <ConfirmDialog
          danger
          title={t('invoice.remove')}
          confirm={t('invoice.remove')}
          error={remove.error}
          busy={remove.isPending}
          onConfirm={() => {
            remove.mutate({
              params: { id: file.id, partId: invoice.id },
              body: { version: file.version },
            });
          }}
          onClose={() => {
            setOpen(null);
          }}
        >
          <p>{t('invoice.removeText')}</p>
        </ConfirmDialog>
      )}
    </>
  );
}

function useColumns({
  code,
  lots,
  update,
  nextUnit,
}: {
  code: string;
  lots: boolean;
  update: (key: string, change: Partial<DraftLine>) => void;
  nextUnit: (line: DraftLine) => void;
}): EntryColumn<DraftLine>[] {
  const t = useT();
  const name = useNames();
  /** A cell for a figure. Emptied where the figure may be missing. */
  const figure = (
    key: 'quantity' | 'unitPriceForeign' | 'weightKg' | 'volumeM3',
    header: string,
    mayBeEmpty: boolean,
  ): Edit => ({
    label: (row) => `${header}, ${row.sku}`,
    value: (row) => typing(row[key]),
    commit: (row, typed) => {
      if (mayBeEmpty && typed.trim() === '') {
        if (row[key] !== null) update(row.key, { [key]: null });
        return true;
      }
      const value = parseDecimalInput(typed);
      if (value === null || !isPositive(value)) return false;
      if (row[key] === null || compare(value, row[key]) !== 0) {
        // The weight of a line follows its quantity, unless a new one is typed.
        const scaled = (measure: string | null) =>
          measure && round(quotient(multiply(measure, value), row.quantity), 2);
        update(row.key, {
          [key]: value,
          ...(key === 'quantity'
            ? { weightKg: scaled(row.weightKg), volumeM3: scaled(row.volumeM3) }
            : {}),
        });
      }
      return true;
    },
    numeric: true,
  });
  const words = (
    key: 'hsCode' | 'lotNumber',
    header: string,
    enabled: (row: DraftLine) => boolean = () => true,
  ): Edit => ({
    label: (row) => `${header}, ${row.sku}`,
    value: (row) => row[key] ?? '',
    commit: (row, typed) => {
      const value = typed.trim() || null;
      if (value && value.length > (key === 'hsCode' ? 20 : 80)) return false;
      if (value !== row[key]) update(row.key, { [key]: value });
      return true;
    },
    enabled,
  });
  const date = (key: 'productionDate' | 'expiryDate', header: string): Edit => ({
    label: (row) => `${header}, ${row.sku}`,
    value: (row) => (row[key] ? formatDate(row[key]) : ''),
    commit: (row, typed) => {
      const value = typed.trim() ? parseDateInput(typed, algiersDate(new Date())) : null;
      if (typed.trim() && value === null) return false;
      if (value !== row[key]) update(row.key, { [key]: value });
      return true;
    },
    numeric: true,
    enabled: (row) => row.tracksLots,
  });
  const measure = (value: string | null) => value !== null && <Quantity value={value} />;
  const priceHeader = t('goods.price', { currency: code });
  return [
    {
      key: 'reference',
      header: t('goods.reference'),
      share: 1.1,
      cell: (row) => <Figure className="text-ink2">{row.sku}</Figure>,
    },
    {
      key: 'name',
      header: t('goods.name'),
      share: 2.5,
      cell: (row) => <bdi>{name(row.nameFr, row.nameAr)}</bdi>,
    },
    {
      key: 'unit',
      header: t('goods.unit'),
      share: 1.3,
      cell: (row) =>
        row.packFr && (
          <>
            {name(row.packFr, row.packAr)}{' '}
            {compare(row.packQuantity, '1') !== 0 && (
              <Figure className="text-ink2">× {typing(row.packQuantity)}</Figure>
            )}
          </>
        ),
      pick: { label: (row) => `${t('goods.unit')}, ${row.sku}`, open: nextUnit },
    },
    {
      key: 'quantity',
      header: t('goods.quantity'),
      share: 0.9,
      figure: true,
      cell: (row) => <Quantity value={row.quantity} />,
      edit: figure('quantity', t('goods.quantity'), false),
    },
    {
      key: 'price',
      header: priceHeader,
      share: 1.05,
      figure: true,
      cell: (row) => <Amount value={row.unitPriceForeign} />,
      edit: figure('unitPriceForeign', priceHeader, false),
    },
    {
      key: 'amount',
      header: t('goods.total'),
      share: 1.25,
      figure: true,
      cell: (row) => <Amount value={round(multiply(row.quantity, row.unitPriceForeign), 2)} />,
    },
    {
      key: 'weight',
      header: t('unit.kg'),
      share: 0.9,
      figure: true,
      cell: (row) => measure(row.weightKg),
      edit: figure('weightKg', t('measure.WEIGHT'), true),
    },
    {
      key: 'volume',
      header: t('unit.m3'),
      share: 0.8,
      figure: true,
      cell: (row) => measure(row.volumeM3),
      edit: figure('volumeM3', t('measure.VOLUME'), true),
    },
    {
      key: 'hs',
      header: t('goods.hsCode'),
      share: 1.15,
      cell: (row) => row.hsCode && <Figure>{row.hsCode}</Figure>,
      edit: words('hsCode', t('goods.hsCode')),
    },
    ...(lots
      ? ([
          {
            key: 'lot',
            header: t('lot.number'),
            share: 1.15,
            cell: (row) =>
              row.lotNumber ? (
                <Figure>{row.lotNumber}</Figure>
              ) : (
                row.tracksLots && <Chip tone="warn">{t('lot.needed')}</Chip>
              ),
            edit: words('lotNumber', t('lot.number'), (row) => row.tracksLots),
          },
          {
            key: 'made',
            header: t('lot.made'),
            share: 1.05,
            cell: (row) => row.productionDate && <Figure>{formatDate(row.productionDate)}</Figure>,
            edit: date('productionDate', t('lot.made')),
          },
          {
            key: 'expiry',
            header: t('lot.expiry'),
            share: 1.05,
            cell: (row) => row.expiryDate && <Figure>{formatDate(row.expiryDate)}</Figure>,
            edit: date('expiryDate', t('lot.expiry')),
          },
        ] satisfies EntryColumn<DraftLine>[])
      : []),
  ];
}
