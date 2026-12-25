import {
  Box,
  Button,
  DataTable,
  DateField,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  GoLink,
  Line,
  LoadingLine,
  NetPanel,
  Notice,
  Quantity,
  TextAreaField,
  useFormCheck,
  useServerFieldErrors,
  useShortcuts,
  useToast,
  Workspace,
  type Column,
} from '@zaki/ui';
import { api, type api as Api, type ResponseOf } from '@zaki/contracts';
import { formatAmount, formatDate, formatQuantity } from '@zaki/i18n';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import { isPositive } from '../decimal.js';
import * as purchases from '../purchases/documents.js';
import * as sales from '../sales/documents.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import { ReasonDialog } from '../shared/reason-dialog.js';
import { LEVELS } from '../stock/paths.js';
import { useWarehouses } from '../stock/use-warehouses.js';
import { useT } from './messages.js';
import { DaysLeft, LOTS, LotState } from './parts.js';

const REFRESH = [
  api.lots.list,
  api.lots.expiring,
  api.lots.get,
  api.lots.trace,
  api.stock.movements,
];
type Trace = ResponseOf<typeof api.lots.trace>;
type Party = Trace['received'][number];

export function LotFile({ id }: { id: string }) {
  const query = useApi(api.lots.trace, { params: { id } });
  if (query.data) return <LotSheet trace={query.data} />;
  return (
    <div className="flex-1 bg-sheet">
      <LoadingLine active={query.isFetching} />
      {query.error && (
        <ErrorNotice
          className="m-5"
          error={query.error}
          onRetry={() => {
            void query.refetch();
          }}
        />
      )}
    </div>
  );
}

/** One lot from the supplier to the last client: the page to have open on the day of a recall. */
function LotSheet({ trace: { lot, received, delivered } }: { trace: Trace }) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const warehouses = useWarehouses();
  const [asking, setAsking] = useState<Api.LotStatus | 'dates' | null>(null);
  const close = () => {
    setAsking(null);
  };
  const change = useAction(api.lots.setStatus, {
    refresh: REFRESH,
    onDone: ({ status, lotNumber }) => {
      close();
      toast(t(`act.done.${status}`, { lot: lotNumber }));
    },
  });
  useShortcuts([
    {
      combo: 'Escape',
      label: t('action.close'),
      run: () => {
        navigate(LOTS);
      },
    },
  ]);
  const clients = new Set(delivered.map((item) => item.partnerId ?? item.number)).size;
  const copy = () => {
    const rows = delivered.map((item) =>
      [
        item.partnerName ?? '',
        item.phone ?? '',
        formatQuantity(item.quantity),
        item.number ?? '',
        formatDate(item.date),
      ].join('\t'),
    );
    void navigator.clipboard.writeText(rows.join('\n')).then(() => {
      toast(t('file.copied'));
    });
  };
  const mayChange = can(api.lots.setStatus);
  const moves = (['AVAILABLE', 'BLOCKED', 'RECALLED'] as const).filter(
    (status) => status !== lot.status,
  );
  return (
    <Workspace
      aside={
        <>
          <Box title={t('file.stock')}>
            {lot.warehouses.length === 0 && <p className="text-ink2">{t('file.nothing')}</p>}
            {lot.warehouses.map((item) => {
              const depot = warehouses.find(({ id }) => id === item.warehouseId);
              return (
                <Line key={item.warehouseId} label={depot && name(depot.name, depot.nameAr)}>
                  <Quantity value={item.onHand} />
                </Line>
              );
            })}
            {lot.warehouses.length > 1 && (
              <Line label={t('field.onHand')} strong ruled>
                <Quantity value={lot.onHand} />
              </Line>
            )}
          </Box>
          {lot.value !== null && isPositive(lot.value) && (
            <NetPanel label={t('field.value')} below={t('dza')}>
              {formatAmount(lot.value)}
            </NetPanel>
          )}
        </>
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3 px-6 pt-5 pb-4">
        <div className="min-w-0">
          <h1 className="text-title">
            <Figure>{lot.lotNumber}</Figure>
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <bdi className="font-medium">{name(lot.nameFr, lot.nameAr)}</bdi>
            <Figure className="text-ink2">{lot.sku}</Figure>
            <GoLink href={`${LEVELS}/${lot.productId}`}>{t('file.product')}</GoLink>
          </p>
          <p className="mt-2">
            <LotState lot={lot} />
          </p>
        </div>
        <dl className="grid min-w-[250px] grid-cols-[auto_1fr] gap-x-5">
          {(
            [
              [
                t('field.production'),
                lot.productionDate && <DateText value={lot.productionDate} />,
              ],
              [
                t('field.expiry'),
                lot.expiryDate ? <DateText value={lot.expiryDate} /> : t('field.noDate'),
              ],
              [t('field.left'), lot.daysLeft !== null && <DaysLeft lot={lot} />],
              [t('field.supplier'), lot.supplierName && <bdi>{lot.supplierName}</bdi>],
            ] as const
          ).map(
            ([label, value]) =>
              value && (
                <div key={label} className="col-span-2 grid grid-cols-subgrid border-b border-rule">
                  <dt className="py-1 text-[13px] text-ink2">{label}</dt>
                  <dd className="truncate py-1 font-medium">{value}</dd>
                </div>
              ),
          )}
        </dl>
      </div>
      {lot.status !== 'AVAILABLE' && (
        <Notice
          className="px-6"
          tone={lot.status === 'RECALLED' ? 'bad' : 'warn'}
          title={t(lot.status === 'RECALLED' ? 'file.recalled' : 'file.blocked')}
        >
          {lot.statusReason && <bdi>{lot.statusReason}</bdi>}{' '}
          {lot.status === 'RECALLED' && clients > 0 && t('file.toCall', { count: clients })}
        </Notice>
      )}
      {(mayChange || can(api.lots.update)) && (
        <div className="flex flex-wrap gap-3 px-6 py-3">
          {mayChange &&
            moves.map((status) => (
              <Button
                key={status}
                variant={status === 'RECALLED' ? 'danger' : 'quiet'}
                onClick={() => {
                  change.reset();
                  setAsking(status);
                }}
              >
                {t(`act.${status}`)}
              </Button>
            ))}
          {can(api.lots.update) && (
            <Button
              variant="quiet"
              onClick={() => {
                setAsking('dates');
              }}
            >
              {t('act.dates')}
            </Button>
          )}
        </div>
      )}
      <div className="grid gap-7 px-6 pt-2 pb-8">
        <Parties
          title={t('file.delivered')}
          hint={t('file.deliveredHint')}
          action={
            delivered.length > 0 && (
              <Button variant="quiet" onClick={copy}>
                {t('file.copy')}
              </Button>
            )
          }
          who={t('file.client')}
          empty={t('file.notDelivered')}
          rows={delivered}
        />
        <Parties
          title={t('file.received')}
          who={t('field.supplier')}
          empty={t('file.notReceived')}
          rows={received}
        />
      </div>
      {asking === 'dates' && <DatesDialog lot={lot} onClose={close} />}
      {asking !== null && asking !== 'dates' && (
        <ReasonDialog
          danger={asking === 'RECALLED'}
          title={t(`act.${asking}`)}
          confirm={t(`act.${asking}`)}
          error={change.error}
          busy={change.isPending}
          onConfirm={(reason) => {
            change.mutate({ params: { id: lot.id }, body: { status: asking, reason } });
          }}
          onClose={close}
        >
          <p>{t(`act.text.${asking}`)}</p>
        </ReasonDialog>
      )}
    </Workspace>
  );
}

/** The paper behind a line, where its number can be opened. */
function hrefOf({ documentId, documentType }: Party): string | null {
  if (!documentId || !documentType) return null;
  const known = { ...sales.KINDS, ...purchases.KINDS };
  const kind = Object.entries(known).find(([type]) => type === documentType)?.[1];
  return kind ? `${kind.path}/${documentId}` : null;
}

function Parties({
  title,
  hint,
  action,
  who,
  empty,
  rows,
}: {
  title: string;
  hint?: string;
  action?: React.ReactNode;
  who: string;
  empty: string;
  rows: readonly Party[];
}) {
  const t = useT();
  const columns: Column<Party>[] = [
    {
      key: 'who',
      header: who,
      share: 2.6,
      cell: (row) =>
        row.partnerName ? (
          <b className="font-semibold">
            <bdi>{row.partnerName}</bdi>
          </b>
        ) : (
          <span className="text-ink2">{t('file.byHand')}</span>
        ),
    },
    {
      key: 'phone',
      header: t('file.phone'),
      share: 1.4,
      cell: (row) =>
        row.phone && (
          <a
            href={`tel:${row.phone.replace(/\s/g, '')}`}
            className="font-medium text-carbon underline underline-offset-3"
          >
            <Figure>{row.phone}</Figure>
          </a>
        ),
    },
    {
      key: 'date',
      header: t('file.date'),
      share: 1.1,
      cell: (row) => <DateText value={row.date} />,
    },
    {
      key: 'paper',
      header: t('file.paper'),
      share: 1.6,
      cell: (row) => {
        const href = hrefOf(row);
        const number = row.number && <Figure>{row.number}</Figure>;
        return href && number ? <GoLink href={href}>{number}</GoLink> : number;
      },
    },
    {
      key: 'quantity',
      header: t('column.quantity'),
      share: 1,
      figure: true,
      cell: (row) => <Quantity value={row.quantity} className="font-semibold" />,
    },
  ];
  return (
    <section>
      <div className="mb-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-name">{title}</h2>
          {hint && rows.length > 0 && <p className="text-ink2">{hint}</p>}
        </div>
        {action}
      </div>
      <DataTable
        label={title}
        columns={columns}
        rows={rows}
        rowKey={(row) => `${row.documentId ?? row.date}-${row.partnerId ?? ''}-${row.quantity}`}
        empty={<EmptyState title={empty} />}
      />
    </section>
  );
}

/** Dates typed wrongly at the reception. The old ones stay in the journal. */
function DatesDialog({ lot, onClose }: { lot: Api.Lot; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [productionDate, setProduction] = useState(lot.productionDate ?? '');
  const [expiryDate, setExpiry] = useState(lot.expiryDate ?? '');
  const [reason, setReason] = useState('');
  const form = useFormCheck(api.lots.update.body, {
    productionDate: productionDate || null,
    expiryDate: expiryDate || null,
    reason,
  });
  const update = useAction(api.lots.update, {
    refresh: REFRESH,
    onDone: ({ lotNumber }) => {
      onClose();
      toast(t('act.dated', { lot: lotNumber }));
    },
  });
  const errors = { ...useServerFieldErrors(update.error), ...form.errors };
  const backwards = productionDate !== '' && expiryDate !== '' && expiryDate < productionDate;
  return (
    <Dialog
      title={t('act.dates')}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body && !backwards) update.mutate({ params: { id: lot.id }, body });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={update.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {update.error && <ErrorNotice error={update.error} />}
      <div className="grid grid-cols-2 gap-4">
        <DateField
          autoFocus
          optional
          label={t('field.production')}
          value={productionDate}
          error={errors.productionDate}
          onChange={setProduction}
        />
        <DateField
          label={t('field.expiry')}
          value={expiryDate}
          error={backwards ? t('act.before') : errors.expiryDate}
          onChange={setExpiry}
        />
      </div>
      <TextAreaField
        label={t('field.reason')}
        hint={t('field.reasonHint')}
        maxLength={500}
        value={reason}
        error={errors.reason}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
    </Dialog>
  );
}
