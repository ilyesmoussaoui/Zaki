import {
  Amount,
  AmountField,
  Box,
  Button,
  EntryGrid,
  ErrorNotice,
  Figure,
  Line,
  NetPanel,
  Rate,
  SelectField,
  useCellFocus,
  useShortcuts,
  useToast,
  Workspace,
  type EntryColumn,
} from '@zaki/ui';
import { api, type BodyOf } from '@zaki/contracts';
import { algiersDate, formatAmount, formatRate, parseDecimalInput } from '@zaki/i18n';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import {
  add,
  compare,
  isPositive,
  isZero,
  multiply,
  quotient,
  round,
  subtract,
  sum,
  typing,
} from '../decimal.js';
import { SupplierPicker } from '../pickers/index.js';
import { useSession } from '../session.js';
import { ChoiceDialog } from '../shared/choice-dialog.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { ChoiceFact, DateFact, SheetHead, TextFact } from '../shared/sheet.js';
import { PrimaryAction } from '../shell/primary-action.js';
import {
  customsValue,
  inDinars,
  rateOf,
  useBackTo,
  useKeepFile,
  type AllocationKey,
  type ChargeKind,
  type ChargePaper,
  type ImportFile,
} from './files.js';
import { LeaveDialog } from './header-form.js';
import { useT } from './messages.js';

interface Row {
  key: string;
  kind: ChargeKind;
  label: string;
  amount: string;
  tvaCode: string | null;
  isCapitalised: boolean;
  allocationKey: AllocationKey;
}
/** A TVA of the declaration. What is not typed follows the value of the goods. */
interface Tax {
  tvaCode: string;
  base: string | null;
  amount: string | null;
}

const CUSTOMS_KINDS = ['CUSTOMS_DUTY', 'CUSTOMS_OTHER', 'INCOME_TAX_ADVANCE'] as const;
const SUPPLIER_KINDS = [
  ...(['FREIGHT', 'INSURANCE', 'TRANSIT', 'PORT', 'DEMURRAGE'] as const),
  ...(['BANK_FEE', 'INLAND_TRANSPORT', 'OTHER'] as const),
] as const;
const KEYS: readonly AllocationKey[] = ['VALUE', 'WEIGHT', 'VOLUME', 'QUANTITY'];

let counter = 0;
const newRow = (kind: ChargeKind, label: string): Row => ({
  key: `c${++counter}`,
  kind,
  label,
  amount: '0',
  tvaCode: null,
  isCapitalised: kind !== 'INCOME_TAX_ADVANCE',
  allocationKey: 'VALUE',
});
const rowsOf = (paper: ChargePaper): Row[] =>
  paper.charges.flatMap(({ kind, id, amountForeign, ...charge }) =>
    kind === 'TVA_NOT_RECOVERED' ? [] : [{ ...charge, kind, key: id, amount: amountForeign }],
  );
const isAdvance = ({ kind }: Row) => kind === 'INCOME_TAX_ADVANCE';

/** A paper that adds to the cost: what customs took, or what a carrier or an agent charged. */
export function ChargesEditor({ file, paperId }: { file: ImportFile; paperId: string }) {
  const t = useT();
  const toast = useToast();
  const keep = useKeepFile();
  const back = useBackTo(file);
  const { can } = useSession();
  const [location, navigate] = useLocation();
  const [search] = useState(() => new URLSearchParams(window.location.search));
  // A paper saved here, and refused when posted, is the same paper the next time.
  const [savedId, setSavedId] = useState<string | null>(null);
  const paper = file.chargeDocuments.find(({ id }) => id === (savedId ?? paperId));
  const kind = paper?.kind ?? (search.get('kind') === 'CUSTOMS' ? 'CUSTOMS' : 'SUPPLIER');
  const customs = kind === 'CUSTOMS';

  const [start] = useState(() => ({
    partner: paper?.partnerId ? { id: paper.partnerId, name: paper.partnerName ?? '' } : null,
    number: paper?.number ?? (customs ? (file.d10Number ?? '') : ''),
    documentDate: paper?.documentDate ?? (customs ? file.d10Date : null),
    dueDate: paper?.dueDate ?? null,
    currencyCode: paper?.currencyCode ?? 'DZD',
    rate: typing(paper?.exchangeRate ?? '1'),
    rows: paper
      ? rowsOf(paper)
      : customs
        ? CUSTOMS_KINDS.map((one) =>
            newRow(one, t(one === 'CUSTOMS_OTHER' ? 'charge.solidarity' : `charge.${one}`)),
          )
        : [],
    taxes: (paper?.taxes ?? []).map((tax): Tax => ({
      tvaCode: tax.tvaCode,
      base: typing(tax.baseHt),
      amount: typing(tax.tvaAmount),
    })),
  }));
  const [draft, setDraft] = useState(start);
  const set = (change: Partial<typeof start>) => {
    setDraft((now) => ({ ...now, ...change }));
  };
  const [choosing, setChoosing] = useState(!customs && !paper?.partnerId);
  const [asking, setAsking] = useState<{ what: 'key' | 'tva'; row: string } | null>(null);
  const [open, setOpen] = useState<'leave' | 'remove' | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const { container, focusCell } = useCellFocus();
  const [firstAmount] = useState(customs && !paper ? start.rows[0]?.key : undefined);
  useEffect(() => {
    if (firstAmount) focusCell(firstAmount, 'amount');
  }, [firstAmount, focusCell]);
  const known = useApi(api.exchangeRates.list, {}, { enabled: !customs });
  const rates = useApi(api.legalRates.forDate, {
    query: { date: draft.documentDate ?? algiersDate(new Date()) },
  });
  const tvaRates = rates.data?.content.tvaRates ?? [];
  const usual = tvaRates.toSorted((a, b) => compare(b.rate, a.rate))[0];
  const rateFor = (code: string | null) => tvaRates.find((rate) => rate.code === code)?.rate ?? '0';

  const { rows } = draft;
  const change = (key: string, next: Partial<Row>) => {
    setDraft((now) => ({
      ...now,
      rows: now.rows.map((row) => (row.key === key ? { ...row, ...next } : row)),
    }));
  };
  const addRow = (one: ChargeKind) => {
    const row = newRow(one, t(`charge.${one}`));
    set({ rows: [...rows, row] });
    focusCell(row.key, 'amount');
  };

  const foreign = draft.currencyCode !== 'DZD';
  const rate = foreign ? rateOf(draft.rate) : '1';
  const dinars = (amount: string) => (rate === null ? '0' : inDinars(amount, rate));
  const goodsValue = customs ? customsValue(file) : null;
  const duties = sum(rows.filter((row) => !isAdvance(row)).map((row) => row.amount));
  /** The base of the import TVA: the goods at the border, and the duties taken on them. */
  const baseOf = (tax: Tax) =>
    tax.base === null
      ? goodsValue === null
        ? ''
        : typing(round(add(goodsValue, duties), 2))
      : tax.base;
  const amountOf = (tax: Tax) => {
    if (tax.amount !== null) return tax.amount;
    const base = parseDecimalInput(baseOf(tax));
    return base === null
      ? ''
      : typing(round(quotient(multiply(base, rateFor(tax.tvaCode)), '100'), 2));
  };
  const taxes: Tax[] =
    draft.taxes.length > 0 || !customs || !usual
      ? draft.taxes
      : [{ tvaCode: usual.code, base: null, amount: null }];
  const setTax = (at: number, next: Partial<Tax>) => {
    set({ taxes: taxes.map((tax, index) => (index === at ? { ...tax, ...next } : tax)) });
  };
  const total = dinars(sum(rows.map((row) => row.amount)));
  const tva = customs
    ? sum(taxes.map((tax) => parseDecimalInput(amountOf(tax)) ?? '0'))
    : sum(
        tvaRates.map(({ code, rate: percent }) =>
          round(
            quotient(
              multiply(
                dinars(sum(rows.filter((row) => row.tvaCode === code).map((row) => row.amount))),
                percent,
              ),
              '100',
            ),
            2,
          ),
        ),
      );

  const create = useAction(api.importFiles.addCharges, {});
  const update = useAction(api.importFiles.updateCharges, {});
  const post = useAction(api.importFiles.postCharges, {});
  const remove = useAction(api.importFiles.removeCharges, {
    onDone: (answer) => {
      keep(answer);
      toast(t('paper.removed'));
      back();
    },
  });
  const failure = create.error ?? update.error ?? post.error;
  const busy = create.isPending || update.isPending || post.isPending;

  const submit = useRef<(posting: boolean) => void>(() => undefined);
  useEffect(() => {
    submit.current = (posting) => {
      if (busy || container.current?.querySelector('[aria-invalid="true"]')) return;
      const filled = rows.filter((row) => isPositive(row.amount));
      if (filled.length === 0) {
        setRefusal(t('paper.empty'));
        return;
      }
      if (rate === null) {
        setRefusal(t('rate.wrong'));
        return;
      }
      if (posting && ((!customs && !draft.partner) || !draft.number || !draft.documentDate)) {
        setRefusal(t(customs ? 'paper.needNumber' : 'paper.needAll'));
        return;
      }
      setRefusal(null);
      const printed = taxes.flatMap((tax) => {
        const baseHt = parseDecimalInput(baseOf(tax));
        const tvaAmount = parseDecimalInput(amountOf(tax));
        return baseHt && tvaAmount && isPositive(baseHt) && isPositive(tvaAmount)
          ? [{ tvaCode: tax.tvaCode, baseHt, tvaAmount }]
          : [];
      });
      const body: BodyOf<typeof api.importFiles.addCharges> = {
        version: file.version,
        kind,
        partnerId: customs ? null : (draft.partner?.id ?? null),
        number: draft.number || null,
        documentDate: draft.documentDate,
        dueDate: draft.dueDate,
        currencyCode: draft.currencyCode,
        exchangeRate: rate,
        charges: filled.map(({ key: _key, ...row }) => row),
        ...(customs ? { taxes: printed } : {}),
      };
      const run = async () => {
        const saved = paper
          ? await update.mutateAsync({ params: { id: file.id, partId: paper.id }, body })
          : await create.mutateAsync({ params: { id: file.id }, body });
        const others = new Set(file.chargeDocuments.map(({ id }) => id));
        const id = paper?.id ?? saved.chargeDocuments.find((one) => !others.has(one.id))?.id;
        if (id !== undefined) setSavedId(id);
        keep(saved);
        if (posting && id !== undefined) {
          const posted = await post.mutateAsync({
            params: { id: file.id, partId: id },
            body: { version: saved.version },
          });
          keep(posted, 'debts');
        }
        toast(t(posting ? 'paper.posted' : 'paper.saved'));
        back();
      };
      // The notice above the grid says what was refused.
      void run().catch(() => null);
    };
  });
  const save = (posting: boolean) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    // Blurring commits the last cell; what it changed is read on the next frame.
    requestAnimationFrame(() => {
      submit.current(posting);
    });
  };
  const leave = () => {
    if (draft !== start) setOpen('leave');
    else back();
  };
  useShortcuts([
    ...(customs
      ? []
      : [
          {
            combo: 'F4',
            label: t('paper.partner'),
            run: () => {
              setChoosing(true);
            },
          },
        ]),
    {
      combo: 'Ctrl+S',
      label: t('paper.saveEstimate'),
      run: () => {
        save(false);
      },
    },
    { combo: 'Escape', label: t('action.close'), run: leave },
  ]);

  const columns: EntryColumn<Row>[] = [
    {
      key: 'number',
      header: t('charge.number'),
      share: 0.7,
      cell: (_row, index) => <Figure className="text-ink3">{index + 1}</Figure>,
    },
    {
      key: 'label',
      header: t('charge.label'),
      share: 3,
      cell: (row) => <bdi>{row.label}</bdi>,
      edit: {
        label: (row) => `${t('charge.label')}, ${t(`charge.${row.kind}`)}`,
        value: (row) => row.label,
        commit: (row, typed) => {
          const label = typed.trim();
          if (!label || label.length > 240) return false;
          if (label !== row.label) change(row.key, { label });
          return true;
        },
      },
    },
    {
      key: 'key',
      header: t('charge.key'),
      share: 1.9,
      cell: (row) =>
        row.isCapitalised ? (
          t(`key.by.${row.allocationKey}`)
        ) : (
          <span className="text-ink2">{t('charge.notCost')}</span>
        ),
      pick: {
        label: (row) => `${t('charge.key')}, ${row.label}`,
        open: (row) => {
          setAsking({ what: 'key', row: row.key });
        },
        enabled: (row) => !isAdvance(row),
      },
    },
    ...(customs || foreign
      ? []
      : [
          {
            key: 'tva',
            header: t('tax.short'),
            share: 0.9,
            figure: true,
            cell: (row: Row) =>
              row.tvaCode !== null &&
              !isZero(rateFor(row.tvaCode)) && <Rate value={rateFor(row.tvaCode)} />,
            pick: {
              label: (row: Row) => `${t('tax.short')}, ${row.label}`,
              open: (row: Row) => {
                setAsking({ what: 'tva', row: row.key });
              },
            },
          },
        ]),
    {
      key: 'amount',
      header: foreign ? `${t('charge.amount')} ${draft.currencyCode}` : t('charge.amount'),
      share: 1.5,
      figure: true,
      cell: (row) => <Amount value={row.amount} />,
      edit: {
        label: (row) => `${t('charge.amount')}, ${row.label}`,
        value: (row) => (isZero(row.amount) ? '' : typing(row.amount)),
        commit: (row, typed) => {
          const percent = typed.includes('%');
          const value = parseDecimalInput(typed.replace('%', '').trim() || '0');
          if (value === null || compare(value, '0') < 0) return false;
          if (percent && goodsValue === null) return false;
          change(row.key, {
            amount: percent ? round(quotient(multiply(goodsValue ?? '0', value), '100'), 2) : value,
          });
          return true;
        },
        numeric: true,
      },
    },
    {
      key: 'result',
      header: t(customs ? 'charge.ofValue' : foreign ? 'goods.value' : 'charge.withTax'),
      share: 1.3,
      figure: true,
      cell: (row) => {
        if (isZero(row.amount)) return null;
        if (customs) {
          return (
            goodsValue !== null && (
              <Rate
                value={round(quotient(multiply(row.amount, '100'), goodsValue), 2)}
                className="text-ink2"
              />
            )
          );
        }
        const amount = dinars(row.amount);
        return (
          <Amount
            value={add(amount, round(quotient(multiply(amount, rateFor(row.tvaCode)), '100'), 2))}
            className="text-ink2"
          />
        );
      },
    },
  ];

  const asked = asking && rows.find(({ key }) => key === asking.row);
  const closeAsk = () => {
    if (asking) focusCell(asking.row, 'amount');
    setAsking(null);
  };
  const currency = known.data?.currencies.find(({ code }) => code === draft.currencyCode);
  return (
    <>
      <Workspace
        aside={
          <>
            {customs && (
              <Box title={t('customs.value')}>
                {goodsValue === null ? (
                  <p className="py-1 text-ink2">{t('customs.noValue')}</p>
                ) : (
                  <>
                    <Line label={t('customs.goods')}>
                      <Amount value={inDinars(file.goodsForeign, file.customsRate ?? '0')} />
                    </Line>
                    <Line label={t('customs.carriage')}>
                      <Amount
                        value={subtract(
                          goodsValue,
                          inDinars(file.goodsForeign, file.customsRate ?? '0'),
                        )}
                      />
                    </Line>
                    <Line label={t('customs.value')} strong ruled>
                      <Amount value={goodsValue} />
                    </Line>
                    <p className="pt-1.5 text-[13px] text-ink2">{t('customs.percent')}</p>
                  </>
                )}
              </Box>
            )}
            {customs && (
              <Box title={t('tax.import')}>
                <div className="grid gap-3 py-1">
                  {taxes.map((tax, at) => (
                    <div key={at} className="grid grid-cols-[100px_1fr] gap-x-3 gap-y-2">
                      <SelectField
                        label={t('tax.rate')}
                        value={tax.tvaCode}
                        options={tvaRates
                          .filter((one) => isPositive(one.rate))
                          .map((one) => ({ value: one.code, label: formatRate(one.rate) }))}
                        onChange={(tvaCode) => {
                          setTax(at, { tvaCode, amount: null });
                        }}
                      />
                      <AmountField
                        label={t('tax.base')}
                        value={baseOf(tax)}
                        onChange={(base) => {
                          setTax(at, { base });
                        }}
                      />
                      <AmountField
                        className="col-start-2"
                        label={t('tax.amount')}
                        value={amountOf(tax)}
                        onChange={(amount) => {
                          setTax(at, { amount });
                        }}
                      />
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap gap-x-4">
                  {usual && (
                    <Button
                      variant="quiet"
                      className="text-[13px]"
                      onClick={() => {
                        const next = tvaRates.find(
                          (one) =>
                            isPositive(one.rate) && !taxes.some((tax) => tax.tvaCode === one.code),
                        );
                        if (next)
                          set({
                            taxes: [...taxes, { tvaCode: next.code, base: '', amount: null }],
                          });
                      }}
                    >
                      {t('tax.add')}
                    </Button>
                  )}
                  {taxes.length > 1 && (
                    <Button
                      variant="quiet"
                      className="text-[13px]"
                      onClick={() => {
                        set({ taxes: taxes.slice(0, -1) });
                      }}
                    >
                      {t('tax.remove')}
                    </Button>
                  )}
                </div>
              </Box>
            )}
            {!customs && (
              <Box title={t('paper.total')}>
                <Line label={t('charges.title')}>
                  <Amount value={total} />
                </Line>
                {!foreign && (
                  <Line label={t('tax.short')}>
                    <Amount value={tva} />
                  </Line>
                )}
              </Box>
            )}
            <NetPanel
              label={t(customs ? 'paper.payCustoms' : 'paper.pay')}
              below={
                <>
                  {t('paper.inCost')}{' '}
                  <Figure className="font-semibold text-sheet">
                    {formatAmount(
                      dinars(sum(rows.filter((row) => row.isCapitalised).map((row) => row.amount))),
                    )}
                  </Figure>{' '}
                  {t('dza')}
                </>
              }
            >
              {formatAmount(add(total, tva))}
            </NetPanel>
          </>
        }
      >
        <SheetHead
          title={t(`paper.${kind}`)}
          state={
            <>
              <Figure className="font-semibold text-ink">{file.number}</Figure>
              <br />
              {t('paper.hint')}
            </>
          }
          party={
            customs ? (
              <div className="min-w-0">
                <p className="text-[13px] text-ink2">{t('file.customsOffice')}</p>
                <p className="mt-0.5 text-name font-semibold">
                  <bdi>{file.customsOffice ?? t('customs.name')}</bdi>
                </p>
              </div>
            ) : choosing ? (
              <SupplierPicker
                onChoose={(chosen) => {
                  set({ partner: { id: chosen.id, name: chosen.legalName } });
                  setChoosing(false);
                }}
                onLeave={() => {
                  setChoosing(false);
                }}
                {...(can(api.suppliers.create)
                  ? {
                      onCreate: (typed: string) => {
                        navigate(
                          `/purchases/suppliers/new?name=${encodeURIComponent(typed)}&back=${encodeURIComponent(`${location}?kind=SUPPLIER`)}`,
                        );
                      },
                    }
                  : {})}
              />
            ) : (
              <div className="min-w-0">
                <p className="text-[13px] text-ink2">{t('paper.partner')}</p>
                <p className="mt-0.5 text-name leading-tight font-semibold">
                  <bdi>{draft.partner?.name ?? t('paper.noPartner')}</bdi>
                </p>
                <Button
                  variant="quiet"
                  className="-ms-1 h-auto! text-[14px]"
                  onClick={() => {
                    setChoosing(true);
                  }}
                >
                  {t(draft.partner ? 'header.changeSupplier' : 'paper.choosePartner')}
                </Button>
              </div>
            )
          }
          facts={
            <div className="grid w-full max-w-[330px] content-start">
              <TextFact
                label={t(customs ? 'file.d10' : 'paper.number')}
                value={draft.number}
                onChange={(number) => {
                  set({ number });
                }}
              />
              <DateFact
                label={t('invoice.date')}
                value={draft.documentDate}
                onChange={(documentDate) => {
                  set({ documentDate });
                }}
              />
              {!customs && (
                <>
                  <DateFact
                    label={t('invoice.due')}
                    value={draft.dueDate}
                    onChange={(dueDate) => {
                      set({ dueDate });
                    }}
                  />
                  <ChoiceFact
                    label={t('file.currency')}
                    value={draft.currencyCode}
                    options={(known.data?.currencies ?? [{ code: draft.currencyCode }]).map(
                      ({ code }) => ({ value: code, label: code }),
                    )}
                    onChange={(currencyCode) => {
                      const next = known.data?.currencies.find((one) => one.code === currencyCode);
                      set({
                        currencyCode,
                        rate: currencyCode === 'DZD' ? '1' : typing(next?.invoiceRate?.rate),
                        // A foreign carrier charges no Algerian TVA.
                        ...(currencyCode === 'DZD'
                          ? {}
                          : { rows: rows.map((row) => ({ ...row, tvaCode: null })) }),
                      });
                    }}
                  />
                </>
              )}
              {foreign && (
                <TextFact
                  label={t('rate.of', { currency: currency?.code ?? draft.currencyCode })}
                  value={draft.rate}
                  onChange={(typed) => {
                    set({ rate: typed });
                  }}
                />
              )}
            </div>
          }
        />
        {failure && <ErrorNotice error={failure} />}
        {refusal && (
          <p role="alert" className="px-5 pb-2 font-medium text-stamp">
            {refusal}
          </p>
        )}
        <EntryGrid
          label={t('charges.title')}
          columns={columns}
          rows={rows}
          rowKey={(row) => row.key}
          container={container}
          onRemove={(row) => {
            set({ rows: rows.filter(({ key }) => key !== row.key) });
          }}
          minWidth={720}
          entry={
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 px-5 py-2">
              <span className="text-ink2">{t('charge.add')}</span>
              {(customs ? CUSTOMS_KINDS : SUPPLIER_KINDS).map((one) => (
                <Button
                  key={one}
                  variant="quiet"
                  className="h-auto! text-[14px]"
                  onClick={() => {
                    addRow(one);
                  }}
                >
                  {t(`charge.${one}`)}
                </Button>
              ))}
            </div>
          }
        />
        <div className="mt-auto flex flex-wrap items-center gap-x-5 px-5 py-3">
          <Button
            busy={busy}
            onClick={() => {
              save(false);
            }}
          >
            {t('paper.saveEstimate')}
          </Button>
          <span className="text-[13px] text-ink2">{t('paper.estimateHint')}</span>
          {paper && (
            <Button
              variant="quiet"
              className="ms-auto text-[13px]"
              onClick={() => {
                setOpen('remove');
              }}
            >
              {t('paper.remove')}
            </Button>
          )}
        </div>
      </Workspace>
      {can(api.importFiles.postCharges) && (
        <PrimaryAction
          busy={busy}
          onRun={() => {
            save(true);
          }}
        >
          {t('paper.post')}
        </PrimaryAction>
      )}
      {asked && asking.what === 'key' && (
        <ChoiceDialog
          title={t('key.title')}
          current={asked.isCapitalised ? asked.allocationKey : 'NONE'}
          choices={[
            ...KEYS.map((key) => ({
              key,
              label: t(`key.by.${key}`),
              note: t(`key.note.${key}`),
            })),
            { key: 'NONE', label: t('charge.notCost'), note: t('key.note.NONE') },
          ]}
          onChoose={(chosen) => {
            const key = KEYS.find((one) => one === chosen);
            change(
              asked.key,
              key ? { allocationKey: key, isCapitalised: true } : { isCapitalised: false },
            );
            closeAsk();
          }}
          onClose={closeAsk}
        />
      )}
      {asked && asking.what === 'tva' && (
        <ChoiceDialog
          title={t('tax.short')}
          current={asked.tvaCode ?? tvaRates.find((one) => one.isExempt)?.code}
          choices={tvaRates.map((one) => ({
            key: one.code,
            label: one.isExempt ? t('tax.none') : formatRate(one.rate),
          }))}
          onChoose={(tvaCode) => {
            change(asked.key, { tvaCode });
            closeAsk();
          }}
          onClose={closeAsk}
        />
      )}
      {open === 'leave' && (
        <LeaveDialog
          onLeave={back}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
      {open === 'remove' && paper && (
        <ConfirmDialog
          danger
          title={t('paper.remove')}
          confirm={t('paper.remove')}
          error={remove.error}
          busy={remove.isPending}
          onConfirm={() => {
            remove.mutate({
              params: { id: file.id, partId: paper.id },
              body: { version: file.version },
            });
          }}
          onClose={() => {
            setOpen(null);
          }}
        >
          <p>{t('paper.removeText')}</p>
        </ConfirmDialog>
      )}
    </>
  );
}
