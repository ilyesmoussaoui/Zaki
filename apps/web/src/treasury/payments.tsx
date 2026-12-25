import { Amount, Chip, DateText, EmptyState, Figure, type Column } from '@zaki/ui';
import { api, type ResponseOf } from '@zaki/contracts';
import { algiersDate } from '@zaki/i18n';
import { useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { useApiPages } from '../api.js';
import { isPositive } from '../decimal.js';
import { useSession } from '../session.js';
import { FilterSelect, LedgerPage, PagedTable } from '../shared/ledger.js';
import { periodOf, PeriodSelect, type Period } from '../shared/period.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import { METHODS } from './parts.js';
import { PAYMENTS } from './paths.js';
import { PaymentForm } from './payment-form.js';
import { PaymentTabs } from './payment-tabs.js';
import { PaymentView } from './payment-view.js';
import { Schedule } from './schedule.js';

export function Payments() {
  const [, params] = useRoute(`${PAYMENTS}/:id`);
  if (params?.id === 'new') return <PaymentForm />;
  if (params?.id === 'schedule') return <Schedule />;
  return params ? <PaymentView key={params.id} id={params.id} /> : <PaymentList />;
}

type Row = ResponseOf<typeof api.payments.list>['items'][number];
const KINDS = [
  'CUSTOMER_RECEIPT',
  'SUPPLIER_PAYMENT',
  'CUSTOMER_REFUND',
  'SUPPLIER_REFUND',
  'EXPENSE',
] as const;

function PaymentList() {
  const t = useT();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [kind, setKind] = useState<'ALL' | (typeof KINDS)[number]>('ALL');
  const [mode, setMode] = useState<'ALL' | (typeof METHODS)[number]>('ALL');
  const [period, setPeriod] = useState<Period>('month');
  const payments = useApiPages(api.payments.list, {
    query: {
      ...periodOf(period, algiersDate(new Date())),
      ...(kind === 'ALL' ? {} : { kind }),
      ...(mode === 'ALL' ? {} : { mode }),
    },
  });
  const columns: Column<Row>[] = [
    {
      key: 'number',
      header: t('payment.number'),
      share: 1.5,
      cell: (row) => <Figure>{row.number}</Figure>,
    },
    {
      key: 'date',
      header: t('column.date'),
      share: 1,
      cell: (row) => <DateText value={row.date} />,
    },
    {
      key: 'partner',
      header: t('payment.party'),
      share: 2.6,
      cell: (row) => <bdi>{row.partner?.name}</bdi>,
    },
    {
      key: 'kind',
      header: t('payment.kind'),
      share: 1.6,
      cell: (row) => t(`movement.${row.kind}`),
    },
    {
      key: 'mode',
      header: t('method.label'),
      share: 1.1,
      cell: (row) => t(`method.${row.mode}`),
    },
    {
      key: 'state',
      header: t('payment.state'),
      share: 1.3,
      cell: (row) =>
        row.reversed ? (
          <Chip tone="bad">{t('payment.reversed')}</Chip>
        ) : (
          isPositive(row.unallocated) && <Chip tone="warn">{t('payment.advance')}</Chip>
        ),
    },
    {
      key: 'in',
      header: t('movement.in'),
      share: 1.3,
      figure: true,
      cell: (row) =>
        row.direction === 'IN' && (
          <Amount value={row.total} className={row.reversed ? 'text-ink3 line-through' : ''} />
        ),
    },
    {
      key: 'out',
      header: t('movement.out'),
      share: 1.3,
      figure: true,
      cell: (row) =>
        row.direction === 'OUT' && (
          <Amount value={row.total} className={row.reversed ? 'text-ink3 line-through' : ''} />
        ),
    },
  ];
  return (
    <LedgerPage
      title={t('payment.title')}
      action={<PaymentTabs current={PAYMENTS} />}
      filters={
        <>
          <FilterSelect
            label={t('payment.kind')}
            value={kind}
            options={[
              { value: 'ALL' as const, label: t('payment.allKinds') },
              ...KINDS.map((value) => ({ value, label: t(`movement.${value}`) })),
            ]}
            onChange={setKind}
          />
          <FilterSelect
            label={t('method.label')}
            value={mode}
            options={[
              { value: 'ALL' as const, label: t('method.all') },
              ...METHODS.map((value) => ({ value, label: t(`method.${value}`) })),
            ]}
            onChange={setMode}
          />
          <PeriodSelect value={period} onChange={setPeriod} />
        </>
      }
    >
      <PagedTable
        pages={payments}
        minWidth={980}
        label={t('payment.title')}
        columns={columns}
        rowKey={(row) => row.id}
        rowHref={(row) => `${PAYMENTS}/${row.id}`}
        empty={<EmptyState title={t('payment.none')}>{t('payment.noneHint')}</EmptyState>}
      />
      {(can(api.payments.receive) || can(api.payments.paySupplier)) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            navigate(`${PAYMENTS}/new`);
          }}
        >
          {t('payment.new')}
        </PrimaryAction>
      )}
    </LedgerPage>
  );
}
