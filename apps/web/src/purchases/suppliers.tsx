import {
  Amount,
  Box,
  Button,
  Chip,
  DataTable,
  DateField,
  DateText,
  EmptyState,
  ErrorNotice,
  Figure,
  GoLink,
  Line,
  LoadingLine,
  NetPanel,
  Notice,
  SearchField,
  Segmented,
  SelectField,
  TextAreaField,
  TextField,
  useFormCheck,
  useLocale,
  useServerFieldErrors,
  useShortcuts,
  useToast,
  Workspace,
  type Column,
} from '@zaki/ui';
import { api, type api as Api, type ResponseOf } from '@zaki/contracts';
import { algiersDate, formatAmount, WILAYAS } from '@zaki/i18n';
import { useDeferredValue, useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { useAction, useApi, useApiPages } from '../api.js';
import { isNegative, isPositive, isZero } from '../decimal.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { backWith, changesOf, FULL, HALF, Part, THIRD, wayBack } from '../shared/form.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { hrefOf, SUPPLIERS } from './documents.js';
import { useT } from './messages.js';

export function Suppliers() {
  const [, statement] = useRoute(`${SUPPLIERS}/:id/statement`);
  const [, params] = useRoute(`${SUPPLIERS}/:id`);
  if (statement) return <SupplierStatement id={statement.id} />;
  return params ? <SupplierFile key={params.id} id={params.id} /> : <SupplierList />;
}

function SupplierList() {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [typed, setTyped] = useState('');
  const [archived, setArchived] = useState<'true' | 'false'>('false');
  const q = useDeferredValue(typed.trim());
  const list = useApiPages(api.suppliers.list, { query: { archived, ...(q ? { q } : {}) } });
  const columns: Column<Api.Supplier>[] = [
    {
      key: 'name',
      header: t('supplier.name'),
      share: 3,
      cell: (row) => <bdi>{name(row.legalName, row.legalNameAr)}</bdi>,
    },
    {
      key: 'code',
      header: t('field.code'),
      share: 1,
      cell: (row) => <Figure className="text-ink2">{row.code}</Figure>,
    },
    {
      key: 'phone',
      header: t('field.phone'),
      share: 1.3,
      cell: (row) => row.phone && <Figure>{row.phone}</Figure>,
    },
    {
      key: 'state',
      header: '',
      share: 1.7,
      cell: (row) => <SupplierChips supplier={row} />,
    },
    {
      key: 'terms',
      header: t('field.paymentTermDays'),
      share: 1,
      figure: true,
      cell: (row) => t('field.inDays', { count: row.paymentTermDays }),
    },
    {
      key: 'balance',
      header: t('supplier.balance'),
      share: 1.4,
      figure: true,
      cell: (row) => <Amount value={row.balance} className="font-semibold" />,
    },
  ];
  return (
    <LedgerPage
      title={t('page.purchases.suppliers')}
      filters={
        <>
          <SearchField label={t('supplier.search')} value={typed} onChange={setTyped} />
          <Segmented<'true' | 'false'>
            label={t('list.state')}
            value={archived}
            options={[
              { value: 'false', label: t('filter.active') },
              { value: 'true', label: t('filter.archived') },
            ]}
            onChange={setArchived}
          />
        </>
      }
    >
      <PagedTable
        pages={list}
        minWidth={880}
        label={t('page.purchases.suppliers')}
        columns={columns}
        rowKey={(row) => row.id}
        rowHref={(row) => `${SUPPLIERS}/${row.id}`}
        empty={
          q || archived === 'true' ? (
            <EmptyState title={t('supplier.nobody')}>{t('supplier.nobodyHint')}</EmptyState>
          ) : (
            <EmptyState title={t('supplier.empty')}>
              {can(api.suppliers.create) && t('supplier.emptyHint')}
            </EmptyState>
          )
        }
      />
      {can(api.suppliers.create) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            navigate(`${SUPPLIERS}/new`);
          }}
        >
          {t('supplier.new')}
        </PrimaryAction>
      )}
    </LedgerPage>
  );
}

function SupplierChips({ supplier }: { supplier: Api.Supplier }) {
  const t = useT();
  return (
    <span className="flex flex-wrap gap-1.5">
      {supplier.isArchived && <Chip>{t('supplier.archived')}</Chip>}
      {supplier.isBlocked && <Chip tone="bad">{t('supplier.blocked')}</Chip>}
      {supplier.missingForTva.length > 0 && <Chip tone="warn">{t('supplier.incomplete')}</Chip>}
    </span>
  );
}

function SupplierFile({ id }: { id: string }) {
  const isNew = id === 'new';
  const query = useApi(api.suppliers.get, { params: { id } }, { enabled: !isNew });
  if (isNew) return <SupplierForm />;
  if (query.data) return <SupplierForm key={query.data.version} supplier={query.data} />;
  return (
    <div className="flex-1 bg-sheet">
      <LoadingLine active={query.isFetching} />
      {query.error && <ErrorNotice className="m-5" error={query.error} />}
    </div>
  );
}

const TEXTS = [
  'legalNameAr',
  'tradeName',
  'rc',
  'nif',
  'nis',
  'ai',
  'address',
  'phone',
  'email',
  'notes',
] as const;
type TextKey = (typeof TEXTS)[number] | 'legalName';
const KINDS = ['COMPANY', 'INDIVIDUAL', 'PUBLIC_BODY', 'FOREIGN'] as const;
const FORMS = api.legalForm.options;

interface SupplierDraft extends Record<TextKey, string> {
  kind: (typeof KINDS)[number];
  legalForm: (typeof FORMS)[number] | '';
  wilayaCode: string;
  paymentTermDays: string;
  leadTimeDays: string;
}
const draftOf = (supplier: Api.Supplier | undefined, legalName: string): SupplierDraft => ({
  ...(Object.fromEntries(TEXTS.map((key) => [key, supplier?.[key] ?? ''])) as Record<
    (typeof TEXTS)[number],
    string
  >),
  legalName: supplier?.legalName ?? legalName,
  kind: supplier?.kind ?? 'COMPANY',
  legalForm: FORMS.find((form) => form === supplier?.legalForm) ?? '',
  wilayaCode: supplier?.wilayaCode ?? '',
  paymentTermDays: String(supplier?.paymentTermDays ?? 0),
  leadTimeDays: supplier?.leadTimeDays == null ? '' : String(supplier.leadTimeDays),
});
/** Digits become a number; anything else stays as typed, so the check of the form refuses it. */
const days = (typed: string) => (/^\d+$/.test(typed.trim()) ? Number(typed) : typed) as number;
const bodyOf = (draft: SupplierDraft) => ({
  ...(Object.fromEntries(TEXTS.map((key) => [key, draft[key].trim() || null])) as Record<
    (typeof TEXTS)[number],
    string | null
  >),
  legalName: draft.legalName.trim(),
  kind: draft.kind,
  legalForm: draft.legalForm || null,
  wilayaCode: draft.wilayaCode || null,
  paymentTermDays: days(draft.paymentTermDays),
  leadTimeDays: draft.leadTimeDays.trim() === '' ? null : days(draft.leadTimeDays),
});

function SupplierForm({ supplier }: { supplier?: Api.Supplier }) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const { locale } = useLocale();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [search] = useState(() => window.location.search);
  const [initial] = useState(() =>
    draftOf(supplier, new URLSearchParams(search).get('name') ?? ''),
  );
  const [draft, setDraft] = useState(initial);
  const [open, setOpen] = useState<'leave' | 'archive' | 'block' | null>(null);
  const mayEdit = can(supplier ? api.suppliers.update : api.suppliers.create);
  const body = bodyOf(draft);
  const changes = changesOf(bodyOf(initial), body);
  const dirty = Object.keys(changes).length > 0;
  const form = useFormCheck(api.suppliers.create.body, body);
  const create = useAction(api.suppliers.create, {
    refresh: [api.suppliers.list],
    onDone: (created) => {
      navigate(backWith(search, 'supplier', created.id) ?? `${SUPPLIERS}/${created.id}`, {
        replace: true,
      });
    },
  });
  const back = wayBack(search);
  const update = useAction(api.suppliers.update, {
    refresh: [api.suppliers.list, api.suppliers.get, api.purchaseDocuments.get],
    onDone: () => {
      setOpen(null);
      toast(t('supplier.saved'));
      if (back) navigate(back);
    },
  });
  const failure = create.error ?? update.error;
  const errors = { ...useServerFieldErrors(failure), ...form.errors };
  const save = () => {
    const checked = form.check();
    if (!checked) return;
    if (!supplier) create.mutate({ body: checked });
    else
      update.mutate({
        params: { id: supplier.id },
        body: { ...changes, version: supplier.version },
      });
  };
  const leave = () => {
    if (dirty && open !== 'leave') setOpen('leave');
    else navigate(back ?? SUPPLIERS);
  };
  const close = () => {
    setOpen(null);
  };
  const mayOrder = supplier && !supplier.isBlocked && can(api.purchaseDocuments.create);
  useShortcuts([
    ...(mayOrder
      ? [
          {
            combo: 'F3',
            label: t('supplier.invoice'),
            run: () => {
              navigate(`/purchases/invoices/new?supplier=${supplier.id}`);
            },
          },
        ]
      : []),
    ...(supplier && can(api.payments.paySupplier)
      ? [
          {
            combo: 'F10',
            label: t('settlement.pay'),
            run: () => {
              navigate(`/treasury/payments/new?supplier=${supplier.id}`);
            },
          },
        ]
      : []),
    { combo: 'Escape', label: t('action.close'), run: leave },
  ]);
  const set = (change: Partial<SupplierDraft>) => {
    setDraft((current) => ({ ...current, ...change }));
  };
  const text = (
    key: Exclude<TextKey, 'notes'> | 'paymentTermDays' | 'leadTimeDays',
    extra: Partial<Parameters<typeof TextField>[0]> = {},
  ) => (
    <TextField
      label={t(`field.${key}`)}
      readOnly={!mayEdit}
      dir="auto"
      autoComplete="off"
      value={draft[key]}
      error={errors[key]}
      onChange={(event) => {
        set({ [key]: event.target.value });
      }}
      {...extra}
    />
  );
  return (
    <>
      <Workspace
        aside={
          supplier && (
            <>
              <Box title={t('acts.title')}>
                <div className="grid justify-items-start gap-1">
                  <GoLink href={`${SUPPLIERS}/${supplier.id}/statement`}>
                    {t('statement.title')}
                  </GoLink>
                  {mayEdit && !supplier.isArchived && (
                    <>
                      <Button
                        variant="quiet"
                        onClick={() => {
                          setOpen('block');
                        }}
                      >
                        {t(supplier.isBlocked ? 'supplier.unblock' : 'supplier.block')}
                      </Button>
                      <Button
                        variant="quiet"
                        onClick={() => {
                          setOpen('archive');
                        }}
                      >
                        {t('supplier.archive')}
                      </Button>
                    </>
                  )}
                </div>
              </Box>
              <NetPanel
                label={t(isNegative(supplier.balance) ? 'supplier.theyOwe' : 'supplier.weOwe')}
                below={t('dza')}
              >
                {formatAmount(supplier.balance.replace(/^-/, ''))}
              </NetPanel>
            </>
          )
        }
      >
        <div className="px-6 pt-5 pb-4">
          <h1 className="text-title">
            {supplier ? (
              <bdi>{name(supplier.legalName, supplier.legalNameAr)}</bdi>
            ) : (
              t('supplier.new')
            )}
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-ink2">
            {supplier ? (
              <>
                <Figure>{supplier.code}</Figure>
                <SupplierChips supplier={supplier} />
              </>
            ) : (
              t('supplier.newHint')
            )}
          </div>
        </div>
        <div className="grid gap-5 px-6 pb-8">
          {failure && <ErrorNotice error={failure} />}
          {supplier && supplier.missingForTva.length > 0 && (
            <Notice tone="warn">{t('warning.identity')}</Notice>
          )}
          <Part title={t('part.identity')}>
            {text('legalName', { className: HALF, autoFocus: !supplier })}
            {text('legalNameAr', { className: HALF, dir: 'rtl', lang: 'ar' })}
            <SelectField
              className={THIRD}
              label={t('field.kind')}
              disabled={!mayEdit}
              value={draft.kind}
              options={KINDS.map((value) => ({ value, label: t(`kind.${value}`) }))}
              onChange={(kind) => {
                set({ kind });
              }}
            />
            {draft.kind !== 'INDIVIDUAL' && (
              <SelectField
                className={THIRD}
                label={t('legal.form')}
                disabled={!mayEdit}
                placeholder={t('field.choose')}
                value={draft.legalForm}
                options={FORMS.map((value) => ({ value, label: t(`form.${value}`) }))}
                onChange={(legalForm) => {
                  set({ legalForm });
                }}
              />
            )}
            {text('tradeName', { className: THIRD })}
          </Part>
          <Part title={t('part.numbers')}>
            {text('nif', { className: HALF, code: true, hint: t('field.nifHint') })}
            {text('rc', { className: HALF, code: true })}
            {text('nis', { className: HALF, code: true })}
            {text('ai', { className: HALF, code: true })}
          </Part>
          <Part title={t('part.place')}>
            {text('address', { className: FULL })}
            <SelectField
              className={THIRD}
              label={t('legal.wilaya')}
              disabled={!mayEdit}
              placeholder={t('field.choose')}
              value={draft.wilayaCode}
              options={Object.entries(WILAYAS)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([value, names]) => ({
                  value,
                  label: `${value} ${locale === 'ar' ? names.ar : names.fr}`,
                }))}
              onChange={(wilayaCode) => {
                set({ wilayaCode });
              }}
            />
            {text('phone', { className: THIRD, code: true, type: 'tel' })}
            {text('email', { className: THIRD, dir: 'ltr', type: 'email' })}
          </Part>
          <Part title={t('part.terms')}>
            {text('paymentTermDays', {
              className: THIRD,
              code: true,
              inputMode: 'numeric',
              hint: t('field.daysHint'),
            })}
            {text('leadTimeDays', {
              className: THIRD,
              code: true,
              inputMode: 'numeric',
              hint: t('field.leadHint'),
            })}
            <TextAreaField
              className={FULL}
              label={t('details.notes')}
              maxLength={2000}
              readOnly={!mayEdit}
              value={draft.notes}
              onChange={(event) => {
                set({ notes: event.target.value });
              }}
            />
          </Part>
        </div>
      </Workspace>
      {mayEdit && (!supplier || dirty) && (
        <PrimaryAction busy={create.isPending || update.isPending} onRun={save}>
          {t(supplier ? 'action.save' : 'supplier.create')}
        </PrimaryAction>
      )}
      {open === 'leave' && (
        <ConfirmDialog
          danger
          title={t('leave.title')}
          confirm={t('leave.confirm')}
          onConfirm={leave}
          onClose={close}
        >
          <p>{t('leave.text')}</p>
        </ConfirmDialog>
      )}
      {supplier && (open === 'archive' || open === 'block') && (
        <ConfirmDialog
          danger={open === 'archive' || !supplier.isBlocked}
          title={t(
            open === 'archive'
              ? 'supplier.archive'
              : supplier.isBlocked
                ? 'supplier.unblock'
                : 'supplier.block',
          )}
          confirm={t('action.confirm')}
          error={update.error}
          busy={update.isPending}
          onConfirm={() => {
            update.mutate({
              params: { id: supplier.id },
              body: {
                ...(open === 'archive'
                  ? { isArchived: true as const }
                  : { isBlocked: !supplier.isBlocked }),
                version: supplier.version,
              },
            });
          }}
          onClose={close}
        >
          <p>
            {t(
              open === 'archive'
                ? 'supplier.archiveText'
                : supplier.isBlocked
                  ? 'supplier.unblockText'
                  : 'supplier.blockText',
            )}
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}

type Entry = ResponseOf<typeof api.suppliers.statement>['items'][number];
const LEDGER = [
  'OPENING',
  'FACTURE',
  'AVOIR',
  'PAYMENT',
  'REFUND',
  'BOUNCED_CHECK',
  'ADJUSTMENT',
  'WRITE_OFF',
  'REVERSAL',
] as const;

function SupplierStatement({ id }: { id: string }) {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const today = algiersDate(new Date());
  const [from, setFrom] = useState(`${today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today);
  const ready = /^\d{4}-\d{2}-\d{2}$/;
  const supplier = useApi(api.suppliers.get, { params: { id } });
  const statement = useApi(
    api.suppliers.statement,
    { params: { id }, query: { from, to } },
    { enabled: ready.test(from) && ready.test(to) && from <= to, keepPrevious: true },
  );
  useShortcuts([
    ...(can(api.payments.paySupplier)
      ? [
          {
            combo: 'F10',
            label: t('settlement.pay'),
            run: () => {
              navigate(`/treasury/payments/new?supplier=${id}`);
            },
          },
        ]
      : []),
    {
      combo: 'Escape',
      label: t('action.close'),
      run: () => {
        navigate(`${SUPPLIERS}/${id}`);
      },
    },
  ]);
  const { data } = statement;
  const columns: Column<Entry>[] = [
    {
      key: 'date',
      header: t('head.date'),
      share: 1,
      cell: (row) => <DateText value={row.entryDate} />,
    },
    {
      key: 'kind',
      header: t('statement.kind'),
      share: 1.6,
      cell: (row) => {
        const kind = LEDGER.find((item) => item === row.kind);
        return kind ? t(`ledger.${kind}`) : row.kind;
      },
    },
    {
      key: 'reference',
      header: t('column.reference'),
      share: 1.5,
      cell: (row) =>
        row.purchaseDocumentId ? (
          <GoLink href={hrefOf({ type: 'FACTURE_FOURNISSEUR', id: row.purchaseDocumentId })}>
            <Figure>{row.reference}</Figure>
          </GoLink>
        ) : (
          <Figure>{row.reference ?? '–'}</Figure>
        ),
    },
    {
      key: 'due',
      header: t('head.due'),
      share: 1,
      cell: (row) => row.dueDate && <DateText value={row.dueDate} />,
    },
    {
      key: 'owed',
      header: t('statement.owed'),
      share: 1.2,
      figure: true,
      cell: (row) => isPositive(row.amount) && <Amount value={row.amount} />,
    },
    {
      key: 'paid',
      header: t('statement.paid'),
      share: 1.2,
      figure: true,
      cell: (row) => isNegative(row.amount) && <Amount value={row.amount.slice(1)} />,
    },
    {
      key: 'balance',
      header: t('statement.balance'),
      share: 1.3,
      figure: true,
      cell: (row) => <Amount value={row.balance} className="font-semibold" />,
    },
  ];
  const error = supplier.error ?? statement.error;
  return (
    <Workspace
      aside={
        data && (
          <>
            {!isZero(data.openingBalance) && (
              <Box title={t('statement.period')}>
                <Line label={t('statement.opening')}>
                  <Amount value={data.openingBalance} />
                </Line>
              </Box>
            )}
            <NetPanel
              label={t(isNegative(data.closingBalance) ? 'supplier.theyOwe' : 'supplier.weOwe')}
              below={t('dza')}
            >
              {formatAmount(data.closingBalance.replace(/^-/, ''))}
            </NetPanel>
          </>
        )
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-4 px-6 pt-5 pb-4">
        <div>
          <p className="text-ink2">{t('statement.title')}</p>
          <h1 className="text-title">
            {supplier.data && <bdi>{name(supplier.data.legalName, supplier.data.legalNameAr)}</bdi>}
          </h1>
          <p className="mt-1">
            <GoLink href={`${SUPPLIERS}/${id}`}>{t('supplier.open')}</GoLink>
          </p>
        </div>
        <div className="flex gap-3">
          <DateField
            className="w-[130px]"
            label={t('statement.from')}
            value={from}
            onChange={setFrom}
          />
          <DateField
            className="w-[130px]"
            label={t('statement.to')}
            value={to}
            error={from <= to ? undefined : t('statement.order')}
            onChange={setTo}
          />
        </div>
      </div>
      <div className="px-6 pb-8">
        {error ? (
          <ErrorNotice error={error} />
        ) : (
          <DataTable
            label={t('statement.title')}
            columns={columns}
            rows={data?.items}
            rowKey={(row) => row.id}
            loading={statement.isFetching}
            empty={<EmptyState title={t('statement.none')} />}
          />
        )}
      </div>
    </Workspace>
  );
}
