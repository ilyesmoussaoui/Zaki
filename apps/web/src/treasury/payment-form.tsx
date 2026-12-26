import {
  Amount,
  Box,
  Button,
  Chip,
  DateText,
  EmptyState,
  EntryGrid,
  ErrorNotice,
  Figure,
  Line,
  LoadingLine,
  NetPanel,
  Notice,
  problemOf,
  Segmented,
  TextAreaField,
  useCellFocus,
  useShortcuts,
  useToast,
  Workspace,
  type EntryColumn,
} from '@zaki/ui';
import { api, type BodyOf, type ResponseOf } from '@zaki/contracts';
import { algiersDate, formatAmount, parseDecimalInput } from '@zaki/i18n';
import { useDeferredValue, useRef, useState } from 'react';
import { useLocation, useSearch } from 'wouter';
import { useApi } from '../api.js';
import { compare, isPositive, isZero, subtract, sum, typing } from '../decimal.js';
import { ClientPicker, SupplierPicker } from '../pickers/index.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import { typeAmount } from '../shared/type-amount.js';
import { usePlaces } from '../shared/places.js';
import { Fact, SheetHead } from '../shared/sheet.js';
import { useSureAction } from '../shared/sure.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import {
  newPart,
  partBody,
  PartFields,
  placeOf,
  type PartDraft,
  type PartErrors,
} from './parts.js';
import { MONEY, PAYMENTS } from './paths.js';

type Side = 'CUSTOMER' | 'SUPPLIER';
type Item = ResponseOf<typeof api.payments.openItems>['items'][number];
/** Oldest debts first, the ones chosen by hand, or none: the money waits as an advance. */
type Spread = 'OLDEST_FIRST' | 'CHOSEN' | 'NONE';

interface Party {
  readonly id: string;
  readonly name: string;
  readonly nameAr: string | null;
}

/**
 * Money received from a client or paid to a supplier: who, how, and which invoices it settles.
 * F4 the other party, Enter down the invoices, F10 the money, F9 to record.
 */
export function PaymentForm() {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const search = new URLSearchParams(useSearch());
  const today = algiersDate(new Date());

  const sides: readonly Side[] = [
    ...(can(api.payments.receive) ? (['CUSTOMER'] as const) : []),
    ...(can(api.payments.paySupplier) ? (['SUPPLIER'] as const) : []),
  ];
  const [side, setSide] = useState<Side>(
    search.has('supplier') ? 'SUPPLIER' : (sides[0] ?? 'CUSTOMER'),
  );
  const incoming = side === 'CUSTOMER';
  // `?supplier` alone only says which side: the party is still to be chosen.
  const given = search.get(incoming ? 'client' : 'supplier') || null;
  const [picked, setPicked] = useState<Party | null>(null);
  const [choosing, setChoosing] = useState(given === null);
  const partyId = picked?.id ?? given ?? '';
  const client = useApi(
    api.clients.get,
    { params: { id: partyId } },
    { enabled: incoming && partyId !== '' && can(api.clients.get) },
  );
  const supplier = useApi(
    api.suppliers.get,
    { params: { id: partyId } },
    { enabled: !incoming && partyId !== '' && can(api.suppliers.get) },
  );
  const record = incoming ? client.data : supplier.data;
  const party: Party | null = record
    ? { id: record.id, name: record.legalName, nameAr: record.legalNameAr }
    : picked;

  const owed = useApi(
    api.payments.openItems,
    { query: { partnerId: partyId, side } },
    { enabled: partyId !== '' && can(api.payments.openItems) },
  );
  const [parts, setParts] = useState<readonly PartDraft[]>([newPart()]);
  /** `?document`: opened from an invoice, which is the one to settle until the user says otherwise. */
  const asking = owed.data?.items.find(
    ({ documentId }) => documentId && documentId === search.get('document'),
  );
  // At the top, so that nobody looks for it among many.
  const items = [
    ...(asking ? [asking] : []),
    ...(owed.data?.items ?? []).filter((item) => item !== asking),
  ];
  const typed = sum(parts.map(({ amount }) => parseDecimalInput(amount) ?? '0'));
  const askedAmount =
    asking && isPositive(typed) && compare(typed, asking.left) < 0 ? typed : asking?.left;
  const [ownSpread, setSpread] = useState<Spread | null>(null);
  const [ownChoice, setChosen] = useState<Readonly<Record<string, string>> | null>(null);
  const spread = ownSpread ?? (asking ? 'CHOSEN' : 'OLDEST_FIRST');
  const chosen: Readonly<Record<string, string>> =
    ownChoice ?? (asking && askedAmount ? { [asking.entryId]: askedAmount } : {});
  const [errors, setErrors] = useState<Readonly<Record<string, PartErrors>>>({});
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const [reasonMissing, setReasonMissing] = useState(false);
  const places = usePlaces();
  const { container, focusCell } = useCellFocus();
  const money = useRef<HTMLDivElement>(null);

  const picks = items.flatMap(({ entryId }) => {
    const amount = chosen[entryId];
    return amount ? [{ entryId, amount }] : [];
  });
  const chosenTotal = sum(picks.map(({ amount }) => amount));
  /** With one way of paying and invoices chosen by hand, the amount follows the choice. */
  const amountOf = (part: PartDraft): string | null =>
    part.amount.trim() === '' &&
    parts.length === 1 &&
    spread === 'CHOSEN' &&
    isPositive(chosenTotal)
      ? chosenTotal
      : parseDecimalInput(part.amount);
  const allocate = spread === 'CHOSEN' ? (picks.length > 0 ? picks : ('NONE' as const)) : spread;
  const context = (part: PartDraft) => ({
    place: placeOf(part, places.placesFor(part.mode, { incoming })),
    follows: places.followsCheques,
    incoming,
    today,
    amount: amountOf(part),
  });

  // The server works out the duty, the change and what each invoice receives.
  const priced = parts.flatMap((part) => {
    const body = partBody(
      { ...part, reference: part.reference.trim() || '–', bankName: part.bankName.trim() || '––' },
      context(part),
    );
    return 'part' in body ? [body.part] : [];
  });
  const asked = useDeferredValue(
    JSON.stringify({ partnerId: partyId, parts: priced, allocate } satisfies BodyOf<
      typeof api.payments.quoteReceipt
    >),
  );
  const body = JSON.parse(asked) as BodyOf<typeof api.payments.quoteReceipt> &
    BodyOf<typeof api.payments.quoteSupplierPayment>;
  // The deferred body is one render behind, and a quote of nothing is refused.
  const ready = priced.length > 0 && body.partnerId !== '' && body.parts.length > 0;
  const receiptQuote = useApi(
    api.payments.quoteReceipt,
    { body },
    { enabled: ready && incoming, keepPrevious: true },
  );
  const supplierQuote = useApi(
    api.payments.quoteSupplierPayment,
    { body },
    { enabled: ready && !incoming, keepPrevious: true },
  );
  const quote = incoming ? receiptQuote : supplierQuote;
  const figures = ready ? quote.data : undefined;
  const settles = new Map(figures?.allocations.map((item) => [item.entryId, item.amount]));
  const overLimit = figures?.warnings.find((warning) => warning.code === 'CASH_OVER_LIMIT');

  const onDone = (answer: ResponseOf<typeof api.payments.receive>) => {
    toast(t(incoming ? 'pay.received' : 'pay.paid', { count: answer.payments.length }));
    const [first] = answer.payments;
    navigate(first ? `${PAYMENTS}/${first.id}` : PAYMENTS);
  };
  const receive = useSureAction(api.payments.receive, { refresh: MONEY, onDone });
  const pay = useSureAction(api.payments.paySupplier, { refresh: MONEY, onDone });
  const saving = incoming ? receive : pay;
  const refusal = saving.error;
  const wantsReason =
    overLimit !== undefined ||
    (refusal !== null && problemOf(refusal).code === 'treasury.cash_limit_reason_required');

  const save = () => {
    if (globalThis.document.activeElement instanceof HTMLElement) {
      globalThis.document.activeElement.blur();
    }
    if (!party) {
      setChoosing(true);
      return;
    }
    const wrong: Record<string, PartErrors> = {};
    const bodies = parts.flatMap((part) => {
      const made = partBody(part, context(part));
      if ('part' in made) return [made.part];
      wrong[part.key] = Object.fromEntries(
        made.missing.map((field) => [
          field,
          t(field === 'dueDate' ? 'field.invalid' : 'field.required'),
        ]),
      );
      return [];
    });
    setErrors(wrong);
    const explained = !wantsReason || reason.trim().length >= 5;
    setReasonMissing(!explained);
    if (bodies.length < parts.length || !explained) {
      setTimeout(() => {
        globalThis.document.querySelector<HTMLElement>('aside [aria-invalid="true"]')?.focus();
      });
      return;
    }
    if (places.placesFor(parts[0]?.mode ?? 'CASH', { incoming }).length === 0) return;
    const common = {
      partnerId: party.id,
      allocate,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    };
    if (incoming) {
      receive.mutate({
        body: {
          ...common,
          parts: bodies,
          ...(figures && !quote.isFetching ? { expectedTotal: figures.total } : {}),
        },
      });
    } else {
      pay.mutate({
        body: {
          ...common,
          parts: bodies.map(({ amount = '0', tendered: _, ...part }) => ({ ...part, amount })),
          ...(wantsReason ? { cashLimitReason: reason.trim() } : {}),
        },
      });
    }
  };

  const addPart = () => {
    setParts([...parts, newPart(parts.some(({ mode }) => mode === 'CASH') ? 'CHECK' : 'CASH')]);
    setTimeout(() => {
      const groups = money.current?.querySelectorAll<HTMLElement>('[role="radiogroup"]');
      [...(groups ?? [])].at(-1)?.querySelector<HTMLElement>(':checked')?.focus();
    });
  };
  const toMoney = () => {
    money.current?.querySelector<HTMLElement>(':checked')?.focus();
  };
  useShortcuts([
    {
      combo: 'F4',
      label: t(incoming ? 'party.client' : 'party.supplier'),
      run: () => {
        setChoosing(true);
      },
    },
    { combo: 'F6', label: t('part.add'), run: addPart },
    { combo: 'F10', label: t('pay.money'), run: toMoney },
    {
      combo: 'Escape',
      label: t('action.close'),
      run: () => {
        navigate(PAYMENTS);
      },
    },
  ]);

  const choose = (next: Party) => {
    setPicked(next);
    setChoosing(false);
    setChosen(null);
    setTimeout(toMoney);
  };
  const left = party
    ? {
        onLeave: () => {
          setChoosing(false);
        },
      }
    : {};

  const columns: EntryColumn<Item>[] = [
    {
      key: 'reference',
      header: t('open.item'),
      share: 1.8,
      cell: (row) =>
        row.reference ? <Figure>{row.reference}</Figure> : <span>{t('open.opening')}</span>,
    },
    {
      key: 'date',
      header: t('column.date'),
      share: 1.1,
      cell: (row) => <DateText value={row.date} />,
    },
    {
      key: 'due',
      header: t('open.due'),
      share: 1.9,
      cell: (row) => (
        <span className="flex items-center gap-2">
          {row.dueDate && <DateText value={row.dueDate} />}
          {row.overdueDays > 0 && (
            <Chip tone="bad">{t('open.late', { count: row.overdueDays })}</Chip>
          )}
        </span>
      ),
    },
    {
      key: 'total',
      header: t('open.total'),
      share: 1.3,
      figure: true,
      cell: (row) => <Amount value={row.total} className="text-ink2" />,
    },
    {
      key: 'left',
      header: t('open.left'),
      share: 1.3,
      figure: true,
      cell: (row) => <Amount value={row.left} className="font-semibold" />,
    },
    {
      key: 'settled',
      header: t('open.settled'),
      share: 1.4,
      figure: true,
      cell: (row) => {
        const amount = spread === 'CHOSEN' ? chosen[row.entryId] : settles.get(row.entryId);
        return amount !== undefined && !isZero(amount) ? (
          <Amount value={amount} className="font-semibold text-carbon" />
        ) : (
          <span className="text-ink3">–</span>
        );
      },
      edit: {
        label: (row) => t('open.settledOf', { reference: row.reference ?? t('open.opening') }),
        value: (row) =>
          typing(
            (spread === 'CHOSEN' ? chosen[row.entryId] : settles.get(row.entryId)) ?? '',
          ).replace(/^0$/, ''),
        commit: (row, typed) => {
          const amount = typed.trim() === '' ? '0' : parseDecimalInput(typed);
          if (amount === null || amount.startsWith('-') || compare(amount, row.left) > 0)
            return false;
          const before = spread === 'CHOSEN' ? chosen : Object.fromEntries(settles);
          if (compare(before[row.entryId] ?? '0', amount) === 0) return true;
          const { [row.entryId]: _, ...others } = before;
          setChosen(isZero(amount) ? others : { ...others, [row.entryId]: amount });
          setSpread('CHOSEN');
          return true;
        },
        numeric: true,
      },
    },
  ];

  const stamp = figures && !isZero(figures.stampDuty) ? figures.stampDuty : null;
  const changes = figures ? sum(figures.parts.map(({ change }) => change)) : '0';
  return (
    <>
      <Workspace
        wide
        aside={
          <>
            <Box title={t(incoming ? 'pay.howReceived' : 'pay.howPaid')}>
              <div ref={money} className="grid gap-3" onKeyDown={typeAmount}>
                {parts.map((part) => (
                  <PartFields
                    key={part.key}
                    draft={part}
                    places={places}
                    incoming={incoming}
                    errors={errors[part.key] ?? {}}
                    amountHint={
                      part.amount === '' && amountOf(part) !== null
                        ? formatAmount(chosenTotal)
                        : undefined
                    }
                    onChange={(change) => {
                      setParts(
                        parts.map((item) => (item === part ? { ...item, ...change } : item)),
                      );
                      setErrors({});
                    }}
                    onRemove={
                      parts.length > 1
                        ? () => {
                            setParts(parts.filter((item) => item !== part));
                          }
                        : undefined
                    }
                  />
                ))}
              </div>
              {parts.length < 10 && (
                <Button variant="quiet" className="mt-2 text-[13px]" onClick={addPart}>
                  {t('part.add')}
                </Button>
              )}
            </Box>
            {wantsReason && (
              <Box>
                <TextAreaField
                  label={t('pay.limitReason')}
                  rows={2}
                  maxLength={500}
                  value={reason}
                  error={reasonMissing ? t('field.tooShort', { min: 5 }) : undefined}
                  onChange={(event) => {
                    setReason(event.target.value);
                  }}
                />
              </Box>
            )}
            {figures && (
              <Box>
                <Line label={t('pay.credited')}>
                  <Amount value={figures.amount} />
                </Line>
                {stamp && (
                  <Line label={t('pay.stamp')}>
                    <Amount value={stamp} />
                  </Line>
                )}
                {isPositive(changes) && (
                  <Line label={t('pay.change')} strong>
                    <Amount value={changes} />
                  </Line>
                )}
                {!isZero(figures.unallocated) && (
                  <Line label={t('pay.advance')} note={t('pay.advanceHint')}>
                    <Amount value={figures.unallocated} />
                  </Line>
                )}
              </Box>
            )}
            <NetPanel
              label={t(incoming ? 'pay.toReceive' : 'pay.toPay')}
              below={t(stamp ? 'pay.withStamp' : 'pay.currency')}
            >
              {formatAmount(figures?.total ?? '0')}
            </NetPanel>
          </>
        }
      >
        <SheetHead
          title={t(incoming ? 'pay.receipt' : 'pay.supplier')}
          state={
            sides.length > 1 && (
              <div className="mt-2">
                <Segmented<Side>
                  label={t('pay.side')}
                  value={side}
                  options={sides.map((value) => ({ value, label: t(`side.${value}`) }))}
                  onChange={(value) => {
                    setSide(value);
                    setPicked(null);
                    setChosen(null);
                    setChoosing(true);
                    navigate(`${PAYMENTS}/new`, { replace: true });
                  }}
                />
              </div>
            )
          }
          party={
            choosing || !party ? (
              choosing ? (
                incoming ? (
                  <ClientPicker
                    onChoose={(item) => {
                      choose({ id: item.id, name: item.legalName, nameAr: item.legalNameAr });
                    }}
                    {...left}
                  />
                ) : (
                  <SupplierPicker
                    onChoose={(item) => {
                      choose({ id: item.id, name: item.legalName, nameAr: item.legalNameAr });
                    }}
                    {...left}
                  />
                )
              ) : (
                <LoadingLine active />
              )
            ) : (
              <div className="min-w-0">
                <p className="text-[13px] text-ink2">
                  {t(incoming ? 'party.client' : 'party.supplier')}
                </p>
                <p className="mt-0.5 truncate text-name font-semibold">
                  <bdi>{name(party.name, party.nameAr)}</bdi>
                </p>
                <p className="truncate text-ink2">
                  <bdi>{record?.address}</bdi>
                </p>
              </div>
            )
          }
          facts={
            <div className="grid w-full max-w-[330px] content-start">
              <Fact label={t('column.date')}>
                <DateText value={today} />
              </Fact>
              {owed.data && (
                <Fact label={t('open.totalLeft')}>
                  <Amount value={owed.data.totalLeft} />
                </Fact>
              )}
              {owed.data && !isZero(owed.data.unallocatedCredit) && (
                <Fact label={t('open.credit')}>
                  <Amount value={owed.data.unallocatedCredit} />
                </Fact>
              )}
            </div>
          }
        />
        {refusal && <ErrorNotice error={refusal} />}
        {!refusal && quote.error && ready && <ErrorNotice error={quote.error} />}
        {figures?.warnings.map((warning) => (
          <Notice key={warning.code} tone="warn">
            {warning.code === 'BOUNCED_CHECK_CLIENT' && t('warn.bounced')}
            {warning.code === 'SEVERAL_CASH_RECEIPTS_TODAY' &&
              t('warn.several', { count: warning.count, amount: formatAmount(warning.amount) })}
            {warning.code === 'CASH_OVER_LIMIT' &&
              t('warn.overLimit', {
                reference: warning.reference ?? '–',
                total: formatAmount(warning.documentTotal),
                limit: formatAmount(warning.limit),
              })}
          </Notice>
        ))}
        {party && items.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 px-5 pb-2">
            <span className="text-[13px] text-ink2">{t('spread.label')}</span>
            <Segmented<Spread>
              label={t('spread.label')}
              value={spread}
              options={(['OLDEST_FIRST', 'CHOSEN', 'NONE'] as const).map((value) => ({
                value,
                label: t(`spread.${value}`),
              }))}
              onChange={(value) => {
                setSpread(value);
                const [first] = items;
                if (value === 'CHOSEN' && first) focusCell(first.entryId, 'settled');
              }}
            />
            {spread === 'CHOSEN' && (
              <Button
                variant="quiet"
                className="text-[13px]"
                onClick={() => {
                  setChosen(Object.fromEntries(items.map((item) => [item.entryId, item.left])));
                }}
              >
                {t('spread.all')}
              </Button>
            )}
            {spread === 'CHOSEN' && figures && compare(chosenTotal, figures.amount) > 0 && (
              <span className="text-[13px] text-stamp">
                {t('spread.over', { amount: formatAmount(subtract(chosenTotal, figures.amount)) })}
              </span>
            )}
          </div>
        )}
        {owed.error && <ErrorNotice error={owed.error} onRetry={() => void owed.refetch()} />}
        {party && owed.data?.items.length === 0 ? (
          <div className="px-5">
            <EmptyState title={t('open.none')}>{t('open.noneHint')}</EmptyState>
          </div>
        ) : (
          items.length > 0 && (
            <EntryGrid
              label={t('open.title')}
              columns={columns}
              rows={items}
              rowKey={(row) => row.entryId}
              container={container}
              onEnd={toMoney}
              minWidth={820}
            />
          )
        )}
        <div className="mt-auto px-5 py-3">
          <TextAreaField
            label={t('pay.notes')}
            optional
            rows={2}
            maxLength={1000}
            value={notes}
            onChange={(event) => {
              setNotes(event.target.value);
            }}
          />
        </div>
      </Workspace>
      <PrimaryAction busy={saving.isPending} onRun={save}>
        {t(incoming ? 'pay.runReceive' : 'pay.runPay')}
      </PrimaryAction>
    </>
  );
}
