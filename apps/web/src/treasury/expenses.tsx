import {
  Amount,
  AmountField,
  Button,
  CheckField,
  Chip,
  DateField,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  GoLink,
  Rate,
  SelectField,
  TextField,
  useServerFieldErrors,
  useShortcuts,
  useToast,
  type Column,
} from '@zaki/ui';
import { api, type ResponseOf } from '@zaki/contracts';
import { algiersDate, parseDecimalInput } from '@zaki/i18n';
import { useState } from 'react';
import { useAction, useApi, useApiPages } from '../api.js';
import { add, isPositive, isZero, multiply, quotient, round, typing } from '../decimal.js';
import { SupplierPicker } from '../pickers/index.js';
import { useSession } from '../session.js';
import { useDownload } from '../shared/download.js';
import { FilePick, type PickedFile } from '../shared/file-pick.js';
import { FilterSelect, LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { periodOf, PeriodSelect, type Period } from '../shared/period.js';
import { usePlaces } from '../shared/places.js';
import { useSureAction } from '../shared/sure.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import { METHODS } from './parts.js';
import { MONEY, PAYMENTS } from './paths.js';

type Expense = ResponseOf<typeof api.expenses.list>['items'][number];
type Category = ResponseOf<typeof api.expenseCategories.list>['items'][number];

/** Fuel, rent, a repair: what the company pays without buying goods. */
export function Expenses() {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const { busy, download } = useDownload();
  const [categoryId, setCategoryId] = useState('ALL');
  const [period, setPeriod] = useState<Period>('month');
  const [open, setOpen] = useState<'new' | 'categories' | null>(null);
  const categories = useApi(api.expenseCategories.list, { query: {} });
  const expenses = useApiPages(api.expenses.list, {
    query: {
      ...periodOf(period, algiersDate(new Date())),
      ...(categoryId === 'ALL' ? {} : { categoryId }),
    },
  });
  const columns: Column<Expense>[] = [
    {
      key: 'date',
      header: t('column.date'),
      share: 1,
      cell: (row) => <DateText value={row.date} />,
    },
    {
      key: 'label',
      header: t('expense.label'),
      share: 2.6,
      cell: (row) => (
        <>
          <bdi className="font-medium">{row.label}</bdi>
          {row.payment.reversed && (
            <>
              {' '}
              <Chip tone="bad">{t('payment.reversed')}</Chip>
            </>
          )}
        </>
      ),
    },
    {
      key: 'category',
      header: t('expense.category'),
      share: 1.5,
      cell: (row) => <bdi>{name(row.category.nameFr, row.category.nameAr)}</bdi>,
    },
    {
      key: 'partner',
      header: t('party.supplier'),
      share: 1.7,
      cell: (row) => <bdi className="text-ink2">{row.partner?.name}</bdi>,
    },
    {
      key: 'payment',
      header: t('expense.payment'),
      share: 1.4,
      cell: (row) => (
        <GoLink href={`${PAYMENTS}/${row.payment.id}`}>
          <Figure>{row.payment.number}</Figure>
        </GoLink>
      ),
    },
    {
      key: 'tva',
      header: t('expense.tva'),
      share: 1.1,
      figure: true,
      cell: (row) =>
        !isZero(row.tvaAmount) && (
          <Amount value={row.tvaAmount} className={row.tvaDeductible ? '' : 'text-ink3'} />
        ),
    },
    {
      key: 'total',
      header: t('expense.ttc'),
      share: 1.2,
      figure: true,
      cell: (row) => <Amount value={row.amountTtc} className="font-semibold" />,
    },
    {
      key: 'receipt',
      header: t('expense.receipt'),
      share: 0.8,
      cell: (row) =>
        row.receiptFileId && (
          <button
            type="button"
            disabled={busy}
            aria-label={t('expense.receiptOf', { label: row.label })}
            className="font-medium text-carbon underline underline-offset-3"
            onClick={() => {
              void download(api.expenses.receipt, { params: { id: row.id } });
            }}
          >
            {t('expense.receipt')}
          </button>
        ),
    },
  ];
  const all = categories.data?.items ?? [];
  const manages = can(api.expenseCategories.create);
  return (
    <LedgerPage
      title={t('expense.title')}
      action={
        manages && (
          <Button
            onClick={() => {
              setOpen('categories');
            }}
          >
            {t('category.title')}
          </Button>
        )
      }
      filters={
        <>
          <FilterSelect
            label={t('expense.category')}
            value={categoryId}
            options={[
              { value: 'ALL', label: t('category.all') },
              ...all.map((item) => ({ value: item.id, label: name(item.nameFr, item.nameAr) })),
            ]}
            onChange={setCategoryId}
          />
          <PeriodSelect value={period} onChange={setPeriod} />
        </>
      }
    >
      <PagedTable
        pages={expenses}
        minWidth={1040}
        label={t('expense.title')}
        columns={columns}
        rowKey={(row) => row.id}
        empty={<EmptyState title={t('expense.none')}>{t('expense.noneHint')}</EmptyState>}
      />
      {can(api.expenses.create) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            setOpen('new');
          }}
        >
          {t('expense.new')}
        </PrimaryAction>
      )}
      {open === 'new' && (
        <ExpenseDialog
          categories={all.filter(({ archived }) => !archived)}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
      {open === 'categories' && (
        <CategoriesDialog
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
    </LedgerPage>
  );
}

const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

function ExpenseDialog({
  categories,
  onClose,
}: {
  categories: readonly Category[];
  onClose: () => void;
}) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const { placesFor } = usePlaces();
  const today = algiersDate(new Date());
  const rates = useApi(api.legalRates.forDate, { query: { date: today } });
  const [typed, setTyped] = useState({
    label: '',
    amount: '',
    reference: '',
    tva: '',
    invoice: '',
    invoiceDate: '',
  });
  const [categoryId, setCategoryId] = useState('');
  const [naming, setNaming] = useState(false);
  const [mode, setMode] = useState<(typeof METHODS)[number]>('CASH');
  const [placeId, setPlaceId] = useState('');
  const [tvaCode, setTvaCode] = useState('NONE');
  const [deductible, setDeductible] = useState(false);
  const [supplier, setSupplier] = useState<{ id: string; name: string } | null>(null);
  const [searching, setSearching] = useState(false);
  const [file, setFile] = useState<PickedFile | null>(null);
  const [tried, setTried] = useState(false);

  const places = placesFor(mode, { incoming: false });
  const place = places.find(({ id }) => id === placeId) ?? places[0];
  const category = categories.find(({ id }) => id === categoryId) ?? categories[0];
  const amount = parseDecimalInput(typed.amount);
  const rate = rates.data?.content.tvaRates.find(({ code }) => code === tvaCode);
  const taxed = rate !== undefined && !isZero(rate.rate);
  /** What the rate gives. The receipt wins: its printed amount can be typed over. */
  const usual =
    taxed && amount !== null ? round(quotient(multiply(amount, rate.rate), '100'), 2) : null;
  const tva = typed.tva.trim() === '' ? usual : parseDecimalInput(typed.tva);
  const claims = taxed && deductible;
  const wrong = {
    label: typed.label.trim().length < 2,
    amount: amount === null || !isPositive(amount),
    reference: mode !== 'CASH' && typed.reference.trim() === '',
    tva: taxed && tva === null,
    supplier: claims && !supplier,
    invoice: claims && typed.invoice.trim() === '',
    invoiceDate: typed.invoiceDate !== '' && !isDate(typed.invoiceDate),
  };
  const create = useSureAction(api.expenses.create, {
    refresh: MONEY,
    onDone: () => {
      toast(t('expense.saved'));
      onClose();
    },
  });
  const refused = useServerFieldErrors(create.error);
  const field = (key: keyof typeof typed) => ({
    value: typed[key],
    onChange: (event: { target: { value: string } }) => {
      setTyped({ ...typed, [key]: event.target.value });
    },
  });
  const need = (flag: boolean) => (tried && flag ? t('field.required') : undefined);
  const total = amount === null ? null : taxed && tva ? add(amount, tva) : amount;
  return (
    <Dialog
      title={t('expense.new')}
      wide
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (Object.values(wrong).some(Boolean) || amount === null || !place || !category) return;
        create.mutate({
          body: {
            categoryId: category.id,
            label: typed.label.trim(),
            amountHt: amount,
            accountId: place.id,
            mode,
            ...(supplier ? { partnerId: supplier.id } : {}),
            ...(typed.reference.trim() ? { reference: typed.reference.trim() } : {}),
            ...(file ? { receiptFileId: file.id } : {}),
            ...(taxed && tva
              ? {
                  tva: {
                    code: rate.code,
                    amount: tva,
                    deductible,
                    ...(typed.invoice.trim() ? { invoiceNumber: typed.invoice.trim() } : {}),
                    ...(typed.invoiceDate ? { invoiceDate: typed.invoiceDate } : {}),
                  },
                }
              : {}),
          },
        });
      }}
      footer={
        <>
          {total !== null && (
            <p className="me-auto self-center">
              {t('expense.ttc')} <Amount value={total} unit className="text-[19px] font-semibold" />
            </p>
          )}
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={create.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {(create.error ?? rates.error) && <ErrorNotice error={create.error ?? rates.error} />}
      {categories.length === 0 && (
        <p className="mb-3">
          {t('category.needOne')}{' '}
          <Button
            variant="quiet"
            onClick={() => {
              setNaming(true);
            }}
          >
            {t('category.new')}
          </Button>
        </p>
      )}
      {naming && (
        <CategoryDialog
          onClose={() => {
            setNaming(false);
          }}
        />
      )}
      <div className="grid grid-cols-6 gap-x-4 gap-y-3">
        <TextField
          className="col-span-4"
          label={t('expense.label')}
          autoFocus
          maxLength={240}
          error={refused.label ?? need(wrong.label)}
          {...field('label')}
        />
        <SelectField
          className="col-span-2"
          label={t('expense.category')}
          value={category?.id ?? ''}
          options={categories.map((item) => ({
            value: item.id,
            label: name(item.nameFr, item.nameAr),
          }))}
          onChange={setCategoryId}
        />
        <AmountField
          className="col-span-2"
          label={t(taxed ? 'expense.ht' : 'column.amount')}
          value={typed.amount}
          error={refused.amountHt ?? need(wrong.amount)}
          onChange={(value) => {
            setTyped({ ...typed, amount: value });
          }}
        />
        <SelectField
          className="col-span-2"
          label={t('column.vat')}
          value={tvaCode}
          options={[
            { value: 'NONE', label: t('expense.noTva') },
            ...(rates.data?.content.tvaRates
              .filter((item) => !item.isExempt)
              .map((item) => ({ value: item.code, label: `${typing(item.rate)} %` })) ?? []),
          ]}
          onChange={(value) => {
            setTvaCode(value);
            setTyped({ ...typed, tva: '' });
          }}
        />
        {taxed && (
          <AmountField
            className="col-span-2"
            label={
              <>
                {t('expense.tvaPrinted')} <Rate value={rate.rate} />
              </>
            }
            placeholder={typing(usual)}
            value={typed.tva}
            error={refused['tva.amount'] ? t('expense.tvaWrong') : need(wrong.tva)}
            onChange={(value) => {
              setTyped({ ...typed, tva: value });
            }}
          />
        )}
      </div>
      {taxed && (
        <CheckField
          label={t('expense.deductible')}
          hint={t('expense.deductibleHint')}
          checked={deductible}
          onChange={setDeductible}
        />
      )}
      <div className="grid grid-cols-6 gap-x-4 gap-y-3">
        <div className="col-span-6">
          {searching ? (
            <SupplierPicker
              onChoose={(chosen) => {
                setSupplier({ id: chosen.id, name: name(chosen.legalName, chosen.legalNameAr) });
                setSearching(false);
              }}
              onLeave={() => {
                setSearching(false);
              }}
            />
          ) : (
            <p className="flex items-baseline gap-3">
              <span className="text-ink2">{t('party.supplier')}</span>
              {supplier && <bdi className="font-semibold">{supplier.name}</bdi>}
              <Button
                variant="quiet"
                onClick={() => {
                  setSearching(true);
                }}
              >
                {t(supplier ? 'schedule.otherSupplier' : 'expense.addSupplier')}
              </Button>
              {need(wrong.supplier) && (
                <span role="alert" className="text-label text-stamp">
                  {t('expense.needSupplier')}
                </span>
              )}
            </p>
          )}
        </div>
        {(claims || supplier) && taxed && (
          <>
            <TextField
              className="col-span-3"
              label={t('expense.invoice')}
              optional={!claims}
              code
              maxLength={80}
              error={refused['tva.invoiceNumber'] ?? need(wrong.invoice)}
              {...field('invoice')}
            />
            <DateField
              className="col-span-3"
              label={t('expense.invoiceDate')}
              optional
              value={typed.invoiceDate}
              error={tried && wrong.invoiceDate ? t('field.invalid') : undefined}
              onChange={(invoiceDate) => {
                setTyped({ ...typed, invoiceDate });
              }}
            />
          </>
        )}
        <SelectField
          className="col-span-2"
          label={t('method.label')}
          value={mode}
          options={METHODS.filter((value) => value !== 'DRAFT').map((value) => ({
            value,
            label: t(`method.${value}`),
          }))}
          onChange={setMode}
        />
        <SelectField
          className="col-span-2"
          label={t('part.from')}
          value={place?.id ?? ''}
          options={places.map((item) => ({ value: item.id, label: name(item.name, item.nameAr) }))}
          error={tried && !place ? t('part.noPlace') : undefined}
          onChange={setPlaceId}
        />
        {mode !== 'CASH' && (
          <TextField
            className="col-span-2"
            label={t(mode === 'CHECK' ? 'part.checkNumber' : 'column.reference')}
            code
            maxLength={120}
            error={refused.reference ?? need(wrong.reference)}
            {...field('reference')}
          />
        )}
      </div>
      <FilePick label={t('expense.file')} file={file} onChange={setFile} />
    </Dialog>
  );
}

function CategoriesDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const name = useNames();
  const [editing, setEditing] = useState<Category | 'new' | null>(null);
  const [archived, setArchived] = useState(false);
  const categories = useApi(api.expenseCategories.list, {
    query: archived ? { archived: 'true' as const } : {},
  });
  useShortcuts([
    {
      combo: 'F3',
      label: t('category.new'),
      run: () => {
        setEditing('new');
      },
    },
  ]);
  if (editing) {
    return (
      <CategoryDialog
        {...(editing === 'new' ? {} : { category: editing })}
        onClose={() => {
          setEditing(null);
        }}
      />
    );
  }
  return (
    <Dialog
      title={t('category.title')}
      onClose={onClose}
      footer={
        <>
          <Button
            onClick={() => {
              setEditing('new');
            }}
          >
            {t('category.new')}
          </Button>
          <Button variant="primary" onClick={onClose}>
            {t('action.close')}
          </Button>
        </>
      }
    >
      {categories.error && <ErrorNotice error={categories.error} />}
      <CheckField label={t('account.showArchived')} checked={archived} onChange={setArchived} />
      <ul className="max-h-[50vh] overflow-y-auto border-y border-ink">
        {categories.data?.items.map((item) => (
          <li
            key={item.id}
            className="flex items-center justify-between gap-4 border-b border-rule2 py-1.5 last:border-0"
          >
            <span className="min-w-0">
              <bdi className="font-medium">{name(item.nameFr, item.nameAr)}</bdi>{' '}
              <Figure className="text-ink2">{item.code}</Figure>{' '}
              {item.archived && <Chip>{t('category.archived')}</Chip>}
            </span>
            <span className="flex items-center gap-4">
              {item.glAccountCode && <Figure className="text-ink2">{item.glAccountCode}</Figure>}
              <Button
                variant="quiet"
                onClick={() => {
                  setEditing(item);
                }}
              >
                {t('action.edit')}
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

function CategoryDialog({ category, onClose }: { category?: Category; onClose: () => void }) {
  const t = useT();
  const [typed, setTyped] = useState({
    code: category?.code ?? '',
    nameFr: category?.nameFr ?? '',
    nameAr: category?.nameAr ?? '',
    account: category?.glAccountCode ?? '',
  });
  const [archived, setArchived] = useState(category?.archived ?? false);
  const [tried, setTried] = useState(false);
  const done = { refresh: [api.expenseCategories.list], onDone: onClose };
  const create = useSureAction(api.expenseCategories.create, done);
  const update = useAction(api.expenseCategories.update, done);
  const error = create.error ?? update.error;
  const refused = useServerFieldErrors(error);
  const wrong = {
    code: !category && !/^[A-Z0-9][A-Z0-9_-]{0,29}$/.test(typed.code),
    nameFr: typed.nameFr.trim().length < 2,
    account: typed.account !== '' && !/^(6\d{1,9}|421)$/.test(typed.account),
  };
  const field = (key: keyof typeof typed) => ({
    value: typed[key],
    onChange: (event: { target: { value: string } }) => {
      setTyped({ ...typed, [key]: event.target.value });
    },
  });
  return (
    <Dialog
      title={t(category ? 'category.edit' : 'category.new')}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (Object.values(wrong).some(Boolean)) return;
        const body = {
          nameFr: typed.nameFr.trim(),
          nameAr: typed.nameAr.trim() || null,
          glAccountCode: typed.account || null,
        };
        if (category) update.mutate({ params: { id: category.id }, body: { ...body, archived } });
        else create.mutate({ body: { ...body, code: typed.code } });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={create.isPending || update.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {error && <ErrorNotice error={error} />}
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <TextField
          label={t('category.nameFr')}
          autoFocus
          maxLength={160}
          error={tried && wrong.nameFr ? t('field.required') : undefined}
          {...field('nameFr')}
        />
        <TextField
          label={t('category.nameAr')}
          optional
          dir="rtl"
          maxLength={160}
          {...field('nameAr')}
        />
        {!category && (
          <TextField
            label={t('account.code')}
            code
            maxLength={30}
            hint={t('account.codeHint')}
            error={refused.code ?? (tried && wrong.code ? t('field.invalid') : undefined)}
            value={typed.code}
            onChange={(event) => {
              setTyped({ ...typed, code: event.target.value.toUpperCase() });
            }}
          />
        )}
        <TextField
          label={t('category.account')}
          optional
          code
          inputMode="numeric"
          maxLength={10}
          hint={t('category.accountHint')}
          error={tried && wrong.account ? t('field.invalid') : undefined}
          {...field('account')}
        />
      </div>
      {category && (
        <CheckField
          label={t('category.archive')}
          hint={t('category.archiveHint')}
          checked={archived}
          onChange={setArchived}
        />
      )}
    </Dialog>
  );
}
