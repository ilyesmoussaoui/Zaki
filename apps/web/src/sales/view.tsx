import {
  Amount,
  Box,
  Button,
  CheckField,
  Dialog,
  EntryGrid,
  ErrorNotice,
  Figure,
  GoLink,
  InstantText,
  Line,
  NetPanel,
  Notice,
  SelectField,
  TextAreaField,
  useShortcuts,
  Workspace,
  type Shortcut,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { formatAmount } from '@zaki/i18n';
import { useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import { add, isPositive, isZero, subtract } from '../decimal.js';
import { useSession } from '../session.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useNames } from '../shared/names.js';
import { TotalsLines } from './aside.js';
import { hrefOf, NEXT, type SalesDocument } from './documents.js';
import { lineFrom } from './draft.js';
import type { Receipt } from './editor.js';
import { ChainStrip, ClientBlock, HeadFacts, SheetHead } from './head.js';
import { toneOf, useLineColumns, type LineRow } from './lines.js';
import { useT } from './messages.js';
import { DocumentStatus } from './status.js';

/** A validated paper. Nothing on it changes any more; it can only lead to another one. */
export function DocumentView({
  document,
  receipt,
  onLeave,
}: {
  document: SalesDocument;
  /** The money taken a moment ago, while the client is still at the counter. */
  receipt: Receipt | null;
  onLeave: () => void;
}) {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const container = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<'credit' | 'close' | null>(null);
  const warehouses = useApi(api.warehouses.list, {});
  const record = useApi(
    api.clients.get,
    { params: { id: document.clientId } },
    { enabled: can(api.clients.get) },
  );
  const depots = useMemo(
    () => new Map(warehouses.data?.items.map((item) => [item.id, item.code])),
    [warehouses.data],
  );
  const rows = useMemo<LineRow[]>(
    () =>
      document.lines.map((line) => ({ ...lineFrom(line, line.id), figures: line, fresh: true })),
    [document],
  );
  const columns = useLineColumns({ warehouses: depots, credit: document.type === 'AVOIR' });
  const convert = useAction(api.salesDocuments.convert, {
    refresh: [api.salesDocuments.list, api.salesDocuments.get],
    onDone: (next) => {
      navigate(hrefOf(next));
    },
  });

  const open_ = document.fulfilmentStatus !== 'COMPLETE' && document.fulfilmentStatus !== 'CLOSED';
  const nexts = can(api.salesDocuments.convert) && open_ ? NEXT[document.type] : [];
  const [usual, ...others] = nexts;
  const creditable =
    document.type === 'FACTURE' &&
    document.cancellationStatus !== 'CANCELLED' &&
    can(api.salesDocuments.creditNote);
  const left = subtract(
    subtract(document.totalTtc, document.creditedAmount),
    document.settledAmount,
  );
  const owes = document.type === 'FACTURE' && isPositive(left);

  const keys: Shortcut[] = [
    ...(creditable
      ? [
          {
            combo: 'F7',
            label: t('credit.make'),
            run: () => {
              setOpen('credit');
            },
          },
        ]
      : []),
    ...(owes && can(api.payments.receive)
      ? [
          {
            combo: 'F10',
            label: t('payment.take'),
            run: () => {
              navigate(`/treasury/payments/new?client=${document.clientId}`);
            },
          },
        ]
      : []),
    { combo: 'Escape', label: t('action.close'), run: onLeave },
  ];
  useShortcuts(keys);
  const depot = warehouses.data?.items.find(({ id }) => id === document.warehouseId);

  return (
    <>
      <Workspace
        aside={
          <>
            <Box title={t('total.title')}>
              <TotalsLines document={document} />
              {!isZero(document.totals.stampDuty) && (
                <Line label={t('payment.stamp')}>
                  <Amount value={document.totals.stampDuty} />
                </Line>
              )}
              {document.marginTotal != null && document.type !== 'AVOIR' && (
                <Line label={t('total.margin')}>
                  <Amount value={document.marginTotal} />
                </Line>
              )}
            </Box>
            {document.type === 'FACTURE' && (
              <Box title={t('settlement.title')} action={<DocumentStatus document={document} />}>
                <Line label={t('settlement.paid')}>
                  <Amount value={document.settledAmount} />
                </Line>
                {!isZero(document.creditedAmount) && (
                  <Line label={t('settlement.credited')}>
                    <Amount value={document.creditedAmount} />
                  </Line>
                )}
                <Line label={t('settlement.left')} strong ruled>
                  <Amount value={isPositive(left) ? left : '0'} />
                </Line>
              </Box>
            )}
            {(nexts.length > 0 || creditable) && (
              <Box title={t('next.title')}>
                <div className="grid justify-items-start gap-1">
                  {others.map((to) => (
                    <Button
                      key={to}
                      variant="quiet"
                      onClick={() => {
                        convert.mutate({ params: { id: document.id }, body: { to } });
                      }}
                    >
                      {t(`next.${to}`)}
                    </Button>
                  ))}
                  {creditable && (
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setOpen('credit');
                      }}
                    >
                      {t('credit.make')}
                    </Button>
                  )}
                  {document.type === 'BC' && open_ && can(api.salesDocuments.close) && (
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setOpen('close');
                      }}
                    >
                      {t('close.title')}
                    </Button>
                  )}
                </div>
              </Box>
            )}
            <NetPanel
              label={t(document.type === 'AVOIR' ? 'net.credit' : 'net.title')}
              below={t(isZero(document.totals.stampDuty) ? 'net.currency' : 'net.withStamp')}
            >
              {formatAmount(document.totals.netPayable)}
            </NetPanel>
          </>
        }
      >
        <SheetHead
          title={t(`doc.${document.type}`)}
          state={
            <>
              <Figure className="text-[17px] font-semibold text-ink">{document.number}</Figure>
              {document.validatedAt && (
                <p className="mt-0.5">
                  {t('view.validated')} <InstantText value={document.validatedAt} />
                  {document.validatedBy && (
                    <>
                      , <bdi>{document.validatedBy}</bdi>
                    </>
                  )}
                </p>
              )}
              {document.cancellationStatus === 'CANCELLED' && (
                <p className="mt-1 w-fit border-2 border-stamp px-2 py-0.5 font-semibold text-stamp">
                  {t('view.cancelled')}
                </p>
              )}
            </>
          }
          client={
            <ClientBlock
              client={record.data}
              fallback={{ name: document.clientName, nameAr: document.clientNameAr }}
            />
          }
          facts={
            <HeadFacts
              type={document.type}
              values={{
                issueDate: document.issueDate,
                dueDate: document.dueDate,
                validUntil: document.validUntil,
                seller: document.createdBy,
                warehouse: depot && depots.size > 1 ? name(depot.name, depot.nameAr) : null,
              }}
            />
          }
          chain={document.chain.length > 1 && <ChainStrip chain={document.chain} />}
        />
        {receipt && (
          <Notice tone="ok" title={t('receipt.done', { number: receipt.number })}>
            {t('receipt.due')} <Amount value={receipt.cashDue} unit />
            {receipt.change !== null && isPositive(receipt.change) && (
              <>
                . {t('payment.change')} <Amount value={receipt.change} unit />
              </>
            )}
          </Notice>
        )}
        {convert.error && <ErrorNotice error={convert.error} />}
        <EntryGrid
          label={t('lines.title')}
          columns={columns}
          rows={rows}
          rowKey={(row) => row.key}
          rowTone={(row) =>
            row.isFreeGoods ? 'ok' : document.status === 'DRAFT' ? toneOf(row) : undefined
          }
          container={container}
          minWidth={900}
        />
        <div className="mt-auto space-y-1.5 px-5 py-3 text-[13px] text-ink2">
          {document.notes && <p className="text-ink">{document.notes}</p>}
          {document.amountInWords && (
            <p className="text-ink">{name(document.amountInWords.fr, document.amountInWords.ar)}</p>
          )}
          {document.integrity && (
            <p>
              {t('view.proof', { number: document.integrity.sequenceNo })}{' '}
              <Figure>{document.integrity.recordHash.slice(0, 16)}</Figure>{' '}
              <GoLink href="/fiscal/integrity">{t('view.check')}</GoLink>
            </p>
          )}
        </div>
      </Workspace>
      {usual && (
        <PrimaryAction
          busy={convert.isPending}
          onRun={() => {
            convert.mutate({ params: { id: document.id }, body: { to: usual } });
          }}
        >
          {t(`next.${usual}`)}
        </PrimaryAction>
      )}
      {open === 'credit' && (
        <CreditNoteDialog
          document={document}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
      {open === 'close' && (
        <CloseOrderDialog
          document={document}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
    </>
  );
}

const REASONS = [
  'RETURN',
  'CANCELLATION',
  'QUANTITY_CORRECTION',
  'PRICE_CORRECTION',
  'DISCOUNT',
  'OTHER',
] as const;
type Reason = (typeof REASONS)[number];

/** An invoice is never edited: an avoir undoes all of it or part of it. */
function CreditNoteDialog({ document, onClose }: { document: SalesDocument; onClose: () => void }) {
  const t = useT();
  const [, navigate] = useLocation();
  const [reason, setReason] = useState<Reason>('RETURN');
  const [returnsGoods, setReturnsGoods] = useState(true);
  const [note, setNote] = useState('');
  const make = useAction(api.salesDocuments.creditNote, {
    refresh: [api.salesDocuments.list, api.salesDocuments.get],
    onDone: (avoir) => {
      navigate(hrefOf(avoir));
    },
  });
  return (
    <Dialog
      title={t('credit.make')}
      onClose={onClose}
      onSubmit={() => {
        make.mutate({
          params: { id: document.id },
          body: { reason, returnsGoods, ...(note.trim() ? { note: note.trim() } : {}) },
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={make.isPending}>
            {t('credit.prepare')}
          </Button>
        </>
      }
    >
      {make.error && <ErrorNotice error={make.error} />}
      <p>{t('credit.makeHint')}</p>
      <SelectField
        label={t('field.reason')}
        value={reason}
        options={REASONS.map((value) => ({ value, label: t(`reason.${value}`) }))}
        onChange={(value) => {
          setReason(value);
          setReturnsGoods(value !== 'PRICE_CORRECTION' && value !== 'DISCOUNT');
        }}
      />
      <CheckField
        label={t('credit.returns')}
        hint={t('credit.returnsHint')}
        checked={returnsGoods}
        onChange={setReturnsGoods}
      />
      <TextAreaField
        label={t('details.notes')}
        optional
        rows={2}
        maxLength={1000}
        value={note}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
    </Dialog>
  );
}

function CloseOrderDialog({ document, onClose }: { document: SalesDocument; onClose: () => void }) {
  const t = useT();
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const close = useAction(api.salesDocuments.close, {
    refresh: [api.salesDocuments.list, api.salesDocuments.get, api.products.search],
    onDone: onClose,
  });
  const valid = reason.trim().length >= 5;
  return (
    <Dialog
      title={t('close.title')}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (valid) close.mutate({ params: { id: document.id }, body: { reason: reason.trim() } });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={close.isPending}>
            {t('close.title')}
          </Button>
        </>
      }
    >
      {close.error && <ErrorNotice error={close.error} />}
      <p>{t('close.text')}</p>
      <TextAreaField
        label={t('field.reason')}
        hint={t('field.reasonHint')}
        value={reason}
        error={tried && !valid ? t('field.tooShort', { min: 5 }) : undefined}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
    </Dialog>
  );
}

export type Summary = Api.SalesDocumentSummary;
export const leftOf = (document: Summary): string =>
  subtract(document.totalTtc, add(document.settledAmount, document.creditedAmount));
